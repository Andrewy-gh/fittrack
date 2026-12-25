package billing

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/account"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func allowDeletion(context.Context, pgx.Tx) error { return nil }

func (r *trialLifecycleRepo) ListStripeCustomersForDeletion(context.Context, string) ([]db.ListStripeCustomersForDeletionRow, error) {
	return []db.ListStripeCustomersForDeletionRow{{
		StripeCustomerID:    "cus_123",
		HasLiveSubscription: r.current.Status != "" && !subscriptionEnded(r.current.Status),
	}}, nil
}

func (m *mockRepository) ListStripeCustomersForDeletion(ctx context.Context, userID string) ([]db.ListStripeCustomersForDeletionRow, error) {
	args := m.Called(ctx, userID)
	rows, _ := args.Get(0).([]db.ListStripeCustomersForDeletionRow)
	return rows, args.Error(1)
}

func TestDeletionClosesAllStripeBilling(t *testing.T) {
	type contextKey struct{}
	ctx := user.WithContext(context.WithValue(context.Background(), contextKey{}, "deletion"), "user-123")
	repo := &trialLifecycleRepo{current: db.StripeSubscriptions{StripeSubscriptionID: "sub_latest", Status: "canceled"}}
	var operations []string
	service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
		require.Equal(t, "deletion", r.Context().Value(contextKey{}))
		operation := r.Method + " " + r.URL.Path
		operations = append(operations, operation)
		if r.Method == "GET" {
			require.Equal(t, "cus_123", r.URL.Query().Get("customer"))
		}
		switch operation {
		case "GET /v1/checkout/sessions":
			require.Equal(t, "open", r.URL.Query().Get("status"))
			if r.URL.Query().Get("starting_after") == "" {
				return 200, `{"object":"list","data":[{"id":"cs_open","status":"open","mode":"subscription"}],"has_more":true}`
			}
			return 200, `{"object":"list","data":[{"id":"cs_other","status":"open"}]}`
		case "POST /v1/checkout/sessions/cs_open/expire", "POST /v1/checkout/sessions/cs_other/expire":
			return 200, `{"status":"expired"}`
		case "GET /v1/subscriptions":
			require.Equal(t, "all", r.URL.Query().Get("status"))
			if r.URL.Query().Get("starting_after") == "" {
				return 200, `{"object":"list","has_more":true,"data":[{"id":"sub_latest","status":"canceled"},{"id":"sub_expired","status":"incomplete_expired"}]}`
			}
			return 200, `{"object":"list","data":[
				{"id":"sub_older","status":"active"},{"id":"sub_pending","status":"unpaid"},
				{"id":"sub_due","status":"past_due"},{"id":"sub_unfinished","status":"incomplete"}]}`
		case "DELETE /v1/subscriptions/sub_older", "DELETE /v1/subscriptions/sub_pending",
			"DELETE /v1/subscriptions/sub_due", "DELETE /v1/subscriptions/sub_unfinished":
			return 200, `{"status":"canceled"}`
		default:
			t.Fatalf("unexpected operation %s", operation)
			return 500, ""
		}
	})
	require.NoError(t, service.WithBillingClosed(ctx, func(context.Context, pgx.Tx) error {
		operations = append(operations, "delete local")
		return nil
	}))
	require.Equal(t, []string{
		"GET /v1/checkout/sessions", "GET /v1/checkout/sessions",
		"POST /v1/checkout/sessions/cs_open/expire", "POST /v1/checkout/sessions/cs_other/expire",
		"GET /v1/subscriptions", "GET /v1/subscriptions",
		"DELETE /v1/subscriptions/sub_older", "DELETE /v1/subscriptions/sub_pending",
		"DELETE /v1/subscriptions/sub_due", "DELETE /v1/subscriptions/sub_unfinished",
		"delete local",
	}, operations)
}

func TestDeletionRetryAfterPartialFailure(t *testing.T) {
	ctx := user.WithContext(context.Background(), "user-123")
	firstStatus := "trialing"
	attempts := 0
	service := newTrialTestService(t, &trialLifecycleRepo{}, func(r *http.Request) (int, string) {
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/checkout/sessions":
			return 200, emptyStripeList
		case "GET /v1/subscriptions":
			return 200, fmt.Sprintf(`{"object":"list","data":[{"id":"sub_first","status":%q},{"id":"sub_second","status":"paused"}]}`, firstStatus)
		case "DELETE /v1/subscriptions/sub_first":
			require.Equal(t, "trialing", firstStatus)
			firstStatus = "canceled"
			return 200, `{"id":"sub_first","status":"canceled"}`
		case "DELETE /v1/subscriptions/sub_second":
			attempts++
			if attempts == 1 {
				return 503, `{"error":{"message":"unavailable"}}`
			}
			return 200, `{"id":"sub_second","status":"canceled"}`
		default:
			t.Fatalf("unexpected request %s %s", r.Method, r.URL.Path)
			return 500, ""
		}
	})
	require.ErrorContains(t, service.WithBillingClosed(ctx, func(context.Context, pgx.Tx) error {
		t.Fatal("must not delete local account after Stripe failure")
		return nil
	}), "cancel stripe subscription")
	require.NoError(t, service.WithBillingClosed(ctx, allowDeletion))
	require.Equal(t, 2, attempts)
}

func TestDeletionFailsClosed(t *testing.T) {
	for _, fail := range []string{"GET /v1/checkout/sessions", "POST /v1/checkout/sessions/cs_open/expire", "GET /v1/subscriptions"} {
		t.Run(fail, func(t *testing.T) {
			service := newTrialTestService(t, &trialLifecycleRepo{}, func(r *http.Request) (int, string) {
				if r.Method+" "+r.URL.Path == fail {
					return 403, `{"error":{"message":"unavailable"}}`
				}
				if r.Method == "POST" {
					return 200, `{"id":"cs_open","status":"expired"}`
				}
				return 200, `{"object":"list","data":[{"id":"cs_open","status":"open"}]}`
			})
			require.Error(t, service.WithBillingClosed(user.WithContext(context.Background(), "user-123"), allowDeletion))
		})
	}
}

func TestDeletionWithoutStripeConfiguration(t *testing.T) {
	for _, hasCustomer := range []bool{false, true} {
		repo := new(mockRepository)

		customer := repo.On("ListStripeCustomersForDeletion", mock.Anything, "user-123")
		if hasCustomer {
			customer.Return([]db.ListStripeCustomersForDeletionRow{{StripeCustomerID: "cus_123"}}, nil)
		} else {
			customer.Return(nil, nil)
		}
		service := newTrialTestService(t, repo, func(*http.Request) (int, string) { t.Fatal("unexpected Stripe call"); return 500, "" })
		service.stripeSecretKey = ""
		deleted := false
		err := service.WithBillingClosed(user.WithContext(context.Background(), "user-123"), func(context.Context, pgx.Tx) error {
			deleted = true
			return nil
		})
		require.Equal(t, !hasCustomer, deleted)
		if hasCustomer {
			require.ErrorIs(t, err, ErrBillingNotConfigured)
		} else {
			require.NoError(t, err)
		}
	}
}

// A checkout that passes authentication just before deletion must not recreate
// a Stripe customer or issue another URL after the delete commits.
func TestDeletionExcludesCheckoutUntilCommit(t *testing.T) {
	ctx, pool := setupBillingIntegrationPool(t)
	const userID, customerID = "billing-delete-race", "cus_delete_race"
	ctx = user.WithContext(ctx, userID)
	cleanupBillingSourceScopeTest(t, pool, userID, "sub_delete_race", customerID)
	defer cleanupBillingSourceScopeTest(t, pool, userID, "sub_delete_race", customerID)
	seedBillingUser(t, pool, userID)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)
	_, err := repo.UpsertStripeCustomer(ctx, userID, customerID)
	require.NoError(t, err)
	var calls []string
	service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
		calls = append(calls, r.Method+" "+r.URL.Path)
		return 200, emptyStripeList
	})
	local := account.NewRepository(logger, queries)
	err = service.WithBillingClosed(ctx, func(ctx context.Context, tx pgx.Tx) error {
		require.NotNil(t, tx)
		require.NoError(t, local.DeleteUser(ctx, userID, tx))
		// A different connection still sees the user, and can't get the
		// checkout lock until the transaction containing the delete commits.
		_, err := queries.GetUserByUserID(ctx, userID)
		require.NoError(t, err)
		concurrent, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
		defer cancel()
		_, err = service.CreateCheckoutSession(concurrent)
		require.ErrorContains(t, err, "lock stripe checkout")
		require.ErrorIs(t, err, context.DeadlineExceeded)
		return nil
	})
	require.NoError(t, err)
	_, err = service.CreateCheckoutSession(ctx)
	require.ErrorIs(t, err, ErrBillingAccountDeleted)
	require.Equal(t, []string{"GET /v1/checkout/sessions", "GET /v1/subscriptions"}, calls)
}

func TestDeletionRecordedCustomers(t *testing.T) {
	ctx, pool := setupBillingIntegrationPool(t)
	const userID, first, latest = "billing-delete-history", "cus_delete_first", "cus_delete_latest"
	ctx = user.WithContext(ctx, userID)
	logger := slog.New(slog.DiscardHandler)
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)
	const missing = `{"error":{"type":"invalid_request_error","code":"resource_missing","param":"customer","message":"No such customer"}}`
	for _, tc := range []struct {
		name     string
		statuses []string
		remapped bool
		failPath string
		failure  string
		block    bool
	}{
		{name: "cancel earlier customer", statuses: []string{"active", "canceled"}, remapped: true},
		{name: "missing without subscriptions", failPath: "/v1/checkout/sessions", failure: missing},
		{name: "missing with only ended subscriptions", statuses: []string{"canceled", "incomplete_expired"}, failPath: "/v1/subscriptions", failure: missing},
		{name: "skip ended earlier customer and check latest", statuses: []string{"canceled"}, remapped: true, failPath: "/v1/checkout/sessions", failure: missing},
		{name: "missing earlier customer with active subscription", statuses: []string{"active", "canceled"}, remapped: true, failPath: "/v1/checkout/sessions", failure: missing, block: true},
		{name: "missing with paused subscription", statuses: []string{"paused"}, failPath: "/v1/subscriptions", failure: missing, block: true},
		{name: "missing other resource", failPath: "/v1/subscriptions", failure: `{"error":{"code":"resource_missing","param":"price"}}`, block: true},
		{name: "other customer error", failPath: "/v1/checkout/sessions", failure: `{"error":{"code":"parameter_invalid_empty","param":"customer"}}`, block: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cleanupBillingSourceScopeTest(t, pool, userID, "sub_delete_0", first)
			defer cleanupBillingSourceScopeTest(t, pool, userID, "sub_delete_0", first)
			seedBillingUser(t, pool, userID)
			_, err := repo.UpsertStripeCustomer(ctx, userID, first)
			require.NoError(t, err)
			now := time.Now().UTC()
			for i, status := range tc.statuses {
				_, err = repo.UpsertSubscriptionFromWebhook(ctx, StripeSubscriptionSnapshot{
					UserID: userID, StripeCustomerID: first, StripeSubscriptionID: fmt.Sprintf("sub_delete_%d", i),
					Status: status, StripeEventCreatedAt: &now,
				})
				require.NoError(t, err)
			}
			if tc.remapped {
				_, err = repo.UpsertSubscriptionFromWebhook(ctx, StripeSubscriptionSnapshot{
					UserID: userID, StripeCustomerID: latest, StripeSubscriptionID: "sub_delete_latest",
					Status: "canceled", StripeEventCreatedAt: &now,
				})
				require.NoError(t, err)
			}
			var checked []string
			var canceled []string
			service := newTrialTestService(t, repo, func(r *http.Request) (int, string) {
				if r.Method == http.MethodDelete {
					canceled = append(canceled, r.URL.Path)
					return 200, `{"status":"canceled"}`
				}
				require.Equal(t, http.MethodGet, r.Method)
				customer := r.URL.Query().Get("customer")
				if r.URL.Path == "/v1/checkout/sessions" {
					checked = append(checked, customer)
				}
				if customer == first && r.URL.Path == tc.failPath {
					return 404, tc.failure
				}
				if tc.remapped && r.URL.Path == "/v1/subscriptions" {
					if customer == first {
						return 200, `{"object":"list","data":[{"id":"sub_delete_0","status":"active"}]}`
					}
					return 200, `{"object":"list","data":[{"id":"sub_before_webhook","status":"trialing"}]}`
				}
				return 200, emptyStripeList
			})
			accounts := account.NewService(logger, account.NewRepository(logger, queries), service)
			err = accounts.DeleteCurrentUser(ctx)
			_, lookupErr := queries.GetUserByUserID(ctx, userID)
			if tc.block {
				require.Error(t, err)
				require.NoError(t, lookupErr)
				return
			}
			require.NoError(t, err)
			require.ErrorIs(t, lookupErr, pgx.ErrNoRows)
			if tc.remapped {
				require.ElementsMatch(t, []string{first, latest}, checked)
				want := []string{"/v1/subscriptions/sub_before_webhook"}
				if tc.failure == "" {
					want = append(want, "/v1/subscriptions/sub_delete_0")
				}
				require.ElementsMatch(t, want, canceled)
			} else {
				require.Equal(t, []string{first}, checked)
			}
		})
	}
}
