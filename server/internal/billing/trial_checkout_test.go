package billing

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"github.com/stripe/stripe-go/v83"
)

// This fixture models Stripe's open-to-completed transition and local webhook
// lag independently. It observes the actual request sent to Stripe and the
// public billing status rather than presupposing the trial decision.
func TestCheckoutTrialCancelAndResubscribe(t *testing.T) {
	repo := &trialLifecycleRepo{}
	ctx := user.WithContext(context.Background(), "user-123")
	var open string
	var stripeStatus string
	var checkoutTrialDays []string
	service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/checkout/sessions":
			if open == "" {
				return 200, emptyStripeList
			}
			return 200, fmt.Sprintf(`{"object":"list","data":[{"id":"cs_trial","status":"open","mode":"subscription","client_reference_id":"user-123","metadata":{"feature_key":"ai_chatbot"},"url":%q}]}`, open)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/subscriptions":
			if stripeStatus == "" {
				return 200, emptyStripeList
			}
			return 200, fmt.Sprintf(`{"object":"list","data":[{"id":"sub_trial","status":%q}]}`, stripeStatus)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/checkout/sessions":
			require.NoError(t, r.ParseForm())
			checkoutTrialDays = append(checkoutTrialDays, r.Form.Get("subscription_data[trial_period_days]"))
			return 200, `{"id":"cs_next","url":"https://checkout.example/next"}`
		default:
			t.Fatalf("unexpected Stripe request: %s %s", r.Method, r.URL.Path)
			return 500, ""
		}
	})

	createCheckout := func() string {
		t.Helper()
		checkout, err := service.CreateCheckoutSession(ctx)
		require.NoError(t, err)
		return checkout.URL
	}
	open = createCheckout()
	require.Equal(t, []string{"7"}, checkoutTrialDays)
	require.Equal(t, open, createCheckout(), "retry must reuse the only open trial checkout")
	require.Len(t, checkoutTrialDays, 1)

	now := time.Now().UTC().Truncate(time.Second)
	deliver := func(eventType, id, status string) {
		t.Helper()
		var payload map[string]any
		require.NoError(t, json.Unmarshal(subscriptionEventPayload(t, id, status, false, now, now.Add(time.Hour)), &payload))
		if id == "sub_paid" {
			delete(payload, "trial_start")
			delete(payload, "trial_end")
		}
		raw, err := json.Marshal(payload)
		require.NoError(t, err)
		service.constructEvent = func([]byte, string, string) (stripe.Event, error) {
			return stripe.Event{ID: "evt_" + status, Type: stripe.EventType(eventType), Created: now.Unix(), Data: &stripe.EventData{Raw: raw}}, nil
		}
		require.NoError(t, service.HandleWebhook(ctx, nil, "synthetic"))
	}

	open, stripeStatus = "", "trialing"
	deliver("customer.subscription.created", "sub_trial", "trialing")
	status, err := service.CurrentStatus(ctx)
	require.NoError(t, err)
	require.True(t, status.HasAccess)
	require.Equal(t, &TrialUsageView{Limit: 30}, status.TrialUsage)

	stripeStatus = "canceled"
	deliver("customer.subscription.deleted", "sub_trial", "canceled")
	status, err = service.CurrentStatus(ctx)
	require.NoError(t, err)
	require.False(t, status.HasAccess)
	require.Nil(t, status.TrialUsage)

	createCheckout()
	require.Equal(t, []string{"7", ""}, checkoutTrialDays)
	deliver("customer.subscription.created", "sub_paid", "active")
	status, err = service.CurrentStatus(ctx)
	require.NoError(t, err)
	require.True(t, status.HasAccess)
	require.Nil(t, status.TrialUsage, "a paid resubscription must not expose a new trial allowance")
	require.Nil(t, status.Subscription.TrialEnd)
}

func TestCheckoutWithStripeCustomerHistory(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
		body string
	}{
		{"active", 200, `{"object":"list","data":[{"id":"sub_previous","status":"active"}]}`},
		{"canceled", 200, `{"object":"list","data":[{"id":"sub_previous","status":"canceled"}]}`},
		{"unavailable", 403, `{"error":{"message":"history unavailable"}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			created := false
			service := newTrialTestService(t, &trialLifecycleRepo{}, func(r *http.Request) (int, string) {
				switch {
				case r.Method == http.MethodGet && r.URL.Path == "/v1/checkout/sessions":
					return 200, emptyStripeList
				case r.Method == http.MethodGet && r.URL.Path == "/v1/subscriptions":
					return tc.code, tc.body
				case r.Method == http.MethodPost && r.URL.Path == "/v1/checkout/sessions":
					created = true
					require.NoError(t, r.ParseForm())
					require.False(t, r.Form.Has("subscription_data[trial_period_days]"))
					return 200, `{"id":"cs_paid","url":"https://checkout.example/paid"}`
				default:
					t.Fatalf("unexpected Stripe request: %s %s", r.Method, r.URL.Path)
					return 500, ""
				}
			})
			_, err := service.CreateCheckoutSession(user.WithContext(context.Background(), "user-123"))
			if tc.name == "active" {
				require.Error(t, err)
				require.False(t, created)
			} else if tc.code == 200 {
				require.NoError(t, err)
				require.True(t, created)
			} else {
				require.ErrorContains(t, err, "list stripe customer subscriptions")
				require.False(t, created)
			}
		})
	}
}

func TestTrialCheckoutRetryReusesStripeIdempotencyKeyAfterTimeout(t *testing.T) {
	ctx := user.WithContext(context.Background(), "user-123")
	var keys []string
	expired := false
	service := newTrialTestService(t, &trialLifecycleRepo{}, func(r *http.Request) (int, string) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/checkout/sessions":
			if expired {
				return 200, `{"object":"list","data":[{"id":"cs_original","status":"expired","mode":"subscription","client_reference_id":"user-123","metadata":{"feature_key":"ai_chatbot"}}]}`
			}
			// The successful create is not visible in the list yet.
			return 200, emptyStripeList
		case r.Method == http.MethodGet && r.URL.Path == "/v1/subscriptions":
			return 200, emptyStripeList
		case r.Method == http.MethodPost && r.URL.Path == "/v1/checkout/sessions":
			keys = append(keys, r.Header.Get("Idempotency-Key"))
			switch len(keys) {
			case 1:
				return 504, `{"error":{"message":"gateway timeout"}}`
			case 2:
				return 200, `{"id":"cs_original","url":"https://checkout.example/original"}`
			default:
				return 200, `{"id":"cs_replacement","url":"https://checkout.example/replacement"}`
			}
		default:
			t.Fatalf("unexpected Stripe request: %s %s", r.Method, r.URL.Path)
			return 500, ""
		}
	})

	_, err := service.CreateCheckoutSession(ctx)
	require.ErrorContains(t, err, "create stripe checkout session")
	checkout, err := service.CreateCheckoutSession(ctx)
	require.NoError(t, err)
	require.Equal(t, "https://checkout.example/original", checkout.URL)
	require.Len(t, keys, 2)
	require.NotEmpty(t, keys[0])
	require.Equal(t, keys[0], keys[1], "retry must not mint a second trial session even when Stripe lists none")

	expired = true
	checkout, err = service.CreateCheckoutSession(ctx)
	require.NoError(t, err)
	require.Equal(t, "https://checkout.example/replacement", checkout.URL)
	require.Len(t, keys, 3)
	require.NotEqual(t, keys[1], keys[2], "an expired session must allow a new attempt")
}

const emptyStripeList = `{"object":"list","data":[],"has_more":false}`

func newTrialTestService(t *testing.T, repo Repository, reply func(*http.Request) (int, string)) *Service {
	t.Helper()
	client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		status, payload := reply(r)
		return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(payload)), Request: r}, nil
	})}
	old := stripe.GetBackend(stripe.APIBackend)
	stripe.SetBackend(stripe.APIBackend, stripe.GetBackendWithConfig(stripe.APIBackend, &stripe.BackendConfig{HTTPClient: client, MaxNetworkRetries: stripe.Int64(0)}))
	defer stripe.SetBackend(stripe.APIBackend, old)
	return NewService(slog.New(slog.NewTextHandler(io.Discard, nil)), repo, "sk_test_synthetic", "whsec_synthetic", "price_premium", "https://app.example", 30)
}

type trialLifecycleRepo struct {
	Repository
	current db.StripeSubscriptions
}

func (r *trialLifecycleRepo) WithCheckoutLock(ctx context.Context, _ string, create func(context.Context, checkoutStore, pgx.Tx) error) error {
	return create(ctx, r, nil)
}

func (r *trialLifecycleRepo) GetStripeCustomerByUserID(context.Context, string) (db.StripeCustomers, error) {
	return db.StripeCustomers{StripeCustomerID: "cus_123"}, nil
}

func (r *trialLifecycleRepo) GetCurrentSubscriptionByUserID(context.Context, string) (db.StripeSubscriptions, error) {
	if r.current.StripeSubscriptionID == "" {
		return db.StripeSubscriptions{}, pgx.ErrNoRows
	}
	return r.current, nil
}

func (r *trialLifecycleRepo) GetTrialPromptUsage(context.Context, string, string) (db.AiChatTrialPromptUsage, error) {
	return db.AiChatTrialPromptUsage{}, pgx.ErrNoRows
}

func (r *trialLifecycleRepo) NeedsStripeTrialHistory(context.Context, string, StripeSubscriptionSnapshot) (bool, error) {
	return r.current.StripeSubscriptionID == "", nil
}

func (r *trialLifecycleRepo) ProcessWebhookEvent(ctx context.Context, _, _ string, apply func(context.Context, webhookWrites) error) (bool, error) {
	err := apply(ctx, r)
	return err == nil, err
}

func (r *trialLifecycleRepo) UpsertSubscriptionFromWebhook(_ context.Context, snapshot StripeSubscriptionSnapshot) (db.StripeSubscriptions, error) {
	r.current = db.StripeSubscriptions{
		StripeSubscriptionID: snapshot.StripeSubscriptionID,
		StripePriceID:        textToPg(snapshot.StripePriceID),
		Status:               snapshot.Status,
		TrialEnd:             timePtrToPg(snapshot.TrialEnd),
		CurrentPeriodEnd:     timePtrToPg(snapshot.CurrentPeriodEnd),
	}
	return r.current, nil
}

func TestTrialWebhookChecksStripeHistoryBeforeOpeningWriteTransaction(t *testing.T) {
	const incomingID = "sub_second"
	for _, tc := range []struct {
		name      string
		status    int
		body      string
		wantPrior bool
	}{
		{"out-of-order second trial", 200, `{"object":"list","data":[{"id":"sub_second"},{"id":"sub_first","status":"canceled"}]}`, true},
		{"incoming subscription alone is not history", 200, `{"object":"list","data":[{"id":"sub_second"}]}`, false},
		{"Stripe lookup failure is retryable", 503, `{"error":{"message":"Stripe unavailable"}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := new(mockRepository)
			readHistory := repo.On("NeedsStripeTrialHistory", mock.Anything, "evt_trial", mock.Anything).Return(true, nil).Once()
			stripeRead := false
			if tc.status == 200 {
				repo.On("ProcessWebhookEvent", mock.Anything, "evt_trial", "customer.subscription.created").NotBefore(readHistory).Run(func(mock.Arguments) {
					require.True(t, stripeRead, "Stripe must be checked before the webhook transaction")
				}).Return(true, nil).Once()
				repo.On("UpsertSubscriptionFromWebhook", mock.Anything, mock.MatchedBy(func(snapshot StripeSubscriptionSnapshot) bool {
					return snapshot.StripeSubscriptionID == incomingID && snapshot.PriorTrialUsed == tc.wantPrior
				})).Return(db.StripeSubscriptions{}, nil).Once()
			}
			service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
				require.Equal(t, http.MethodGet, r.Method)
				require.Equal(t, "/v1/subscriptions", r.URL.Path)
				require.Equal(t, "cus_123", r.URL.Query().Get("customer"))
				require.Equal(t, "all", r.URL.Query().Get("status"))
				stripeRead = true
				return tc.status, tc.body
			})
			now := time.Now().UTC().Truncate(time.Second)
			raw := subscriptionEventPayload(t, incomingID, "trialing", false, now, now.Add(time.Hour))
			service.constructEvent = func([]byte, string, string) (stripe.Event, error) {
				return stripe.Event{ID: "evt_trial", Type: "customer.subscription.created", Created: now.Unix(), Data: &stripe.EventData{Raw: raw}}, nil
			}
			recorder := httptest.NewRecorder()
			NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)), service).Webhook(recorder, httptest.NewRequest(http.MethodPost, "/stripe/webhook", nil))
			if tc.status == 200 {
				require.Equal(t, http.StatusOK, recorder.Code)
			} else {
				require.Equal(t, http.StatusInternalServerError, recorder.Code)
				repo.AssertNotCalled(t, "ProcessWebhookEvent", mock.Anything, mock.Anything, mock.Anything)
			}
			require.True(t, stripeRead)
			repo.AssertExpectations(t)
		})
	}
}

// A bank confirmation step can leave the subscription incomplete while its
// Checkout page is still the only place to finish paying.
func TestCheckoutReturnsToUnfinishedPayment(t *testing.T) {
	for _, tc := range []struct {
		name, local, remote, session string
		want                         int
	}{
		{"first trial", subscriptionStatusIncomplete, "incomplete", "", http.StatusOK},
		{"paid", subscriptionStatusIncomplete, "incomplete", "paid", http.StatusOK},
		{"before webhook", "", "incomplete", "", http.StatusOK},
		{"paid in another tab", subscriptionStatusIncomplete, "active", "paid", http.StatusConflict},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &trialLifecycleRepo{}
			if tc.local != "" {
				repo.current = db.StripeSubscriptions{StripeSubscriptionID: "sub_open", Status: tc.local}
			}
			service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
				require.Equal(t, http.MethodGet, r.Method, "must not create or expire a session")
				if r.URL.Path == "/v1/subscriptions" {
					return 200, fmt.Sprintf(`{"object":"list","data":[{"id":"sub_open","status":%q}]}`, tc.remote)
				}
				return 200, fmt.Sprintf(`{"object":"list","data":[{"id":"cs_open","status":"open","mode":"subscription","client_reference_id":"user-123","metadata":{"feature_key":"ai_chatbot","checkout_type":%q},"url":"https://checkout.example/open"}]}`, tc.session)
			})
			req := httptest.NewRequest(http.MethodPost, "/api/billing/checkout-session", nil)
			recorder := httptest.NewRecorder()
			NewHandler(service.logger, service).CreateCheckoutSession(recorder, req.WithContext(user.WithContext(req.Context(), "user-123")))
			require.Equal(t, tc.want, recorder.Code, recorder.Body.String())
			if tc.want == http.StatusOK {
				require.Contains(t, recorder.Body.String(), "https://checkout.example/open")
			}
		})
	}
}

func TestCheckoutRefusesExistingSubscription(t *testing.T) {
	for _, status := range []string{subscriptionStatusTrialing, subscriptionStatusActive, subscriptionStatusPastDue, subscriptionStatusUnpaid, subscriptionStatusIncomplete, subscriptionStatusPaused, "unknown", "before webhook"} {
		t.Run(status, func(t *testing.T) {
			repo := &trialLifecycleRepo{current: db.StripeSubscriptions{StripeSubscriptionID: "sub_local", Status: status}}
			if status == "before webhook" {
				repo.current.Status = "canceled"
			}
			created := false
			service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
				if r.Method == http.MethodPost {
					created = true
					return 200, `{"id":"cs_new","url":"https://checkout.example/new"}`
				}
				if r.URL.Path == "/v1/subscriptions" && status == "before webhook" {
					require.Equal(t, "all", r.URL.Query().Get("status"))
					if r.URL.Query().Get("starting_after") == "" {
						return 200, `{"object":"list","has_more":true,"data":[{"id":"sub_local","status":"canceled"}]}`
					}
					return 200, `{"object":"list","data":[{"id":"sub_remote","status":"active"}]}`
				}
				return 200, emptyStripeList
			})
			req := httptest.NewRequest(http.MethodPost, "/api/billing/checkout-session", nil)
			recorder := httptest.NewRecorder()
			NewHandler(service.logger, service).CreateCheckoutSession(recorder, req.WithContext(user.WithContext(req.Context(), "user-123")))
			require.Equal(t, http.StatusConflict, recorder.Code)
			require.Contains(t, recorder.Body.String(), "already")
			require.False(t, created)
		})
	}
}

func TestPaidCheckoutRetries(t *testing.T) {
	for _, status := range []string{"canceled", "incomplete_expired"} {
		t.Run(status, func(t *testing.T) {
			repo := &trialLifecycleRepo{current: db.StripeSubscriptions{StripeSubscriptionID: "sub_local", StripeCustomerID: "cus_previous", Status: status}}
			ctx := user.WithContext(context.Background(), "user-123")
			var keys []string
			service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
				switch r.Method + " " + r.URL.Path {
				case "GET /v1/checkout/sessions":
					if len(keys) < 2 {
						return 200, emptyStripeList
					}
					return 200, `{"object":"list","data":[{"id":"cs_paid","mode":"subscription","status":"open","client_reference_id":"user-123","metadata":{"feature_key":"ai_chatbot","checkout_type":"paid"},"url":"https://checkout.example/paid"}]}`
				case "GET /v1/subscriptions":
					return 200, emptyStripeList
				case "POST /v1/checkout/sessions":
					require.NoError(t, r.ParseForm())
					require.False(t, r.Form.Has("subscription_data[trial_period_days]"))
					require.Equal(t, "paid", r.Form.Get("metadata[checkout_type]"))
					keys = append(keys, r.Header.Get("Idempotency-Key"))
					if len(keys) == 1 {
						return 504, `{"error":{"message":"timeout"}}`
					}
					return 200, `{"id":"cs_paid","url":"https://checkout.example/paid"}`
				default:
					t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
					return 500, ""
				}
			})
			_, err := service.CreateCheckoutSession(ctx)
			require.Error(t, err)
			first, err := service.CreateCheckoutSession(ctx)
			require.NoError(t, err)
			second, err := service.CreateCheckoutSession(ctx)
			require.NoError(t, err)
			require.Equal(t, first, second)
			require.Len(t, keys, 2)
			require.NotEmpty(t, keys[0])
			require.Equal(t, keys[0], keys[1])
		})
	}
}

func TestPaidCheckoutExpiresOlderAndUnmarkedSessions(t *testing.T) {
	ctx := user.WithContext(context.Background(), "user-123")
	repo := &trialLifecycleRepo{current: db.StripeSubscriptions{StripeSubscriptionID: "sub_old", Status: "canceled"}}
	var expired []string
	service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/checkout/sessions":
			return 200, `{"object":"list","data":[
				{"id":"cs_legacy","status":"open","mode":"subscription","client_reference_id":"user-123","metadata":{"feature_key":"ai_chatbot"}},
				{"id":"cs_older","status":"open","mode":"subscription","client_reference_id":"user-123","metadata":{"feature_key":"ai_chatbot"}},
				{"id":"cs_other","status":"open","mode":"payment"}
			]}`
		case "GET /v1/subscriptions":
			return 200, emptyStripeList
		case "POST /v1/checkout/sessions/cs_older/expire", "POST /v1/checkout/sessions/cs_legacy/expire":
			expired = append(expired, r.URL.Path)
			return 200, `{"status":"expired"}`
		case "POST /v1/checkout/sessions":
			require.ElementsMatch(t, []string{"/v1/checkout/sessions/cs_older/expire", "/v1/checkout/sessions/cs_legacy/expire"}, expired)
			return 200, `{"id":"cs_paid","url":"https://checkout.example/paid"}`
		default:
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
			return 500, ""
		}
	})
	checkout, err := service.CreateCheckoutSession(ctx)
	require.NoError(t, err)
	require.Equal(t, "https://checkout.example/paid", checkout.URL)
}
