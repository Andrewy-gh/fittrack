package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"github.com/stripe/stripe-go/v83/webhook"
)

type stubBillingService struct {
	createCheckoutSession                 func(context.Context) (*CheckoutSessionResponse, error)
	createCustomerPortalSession           func(context.Context, PortalReturnDestination) (*CustomerPortalSessionResponse, error)
	createSubscriptionCancelPortalSession func(context.Context) (*CustomerPortalSessionResponse, error)
	currentStatus                         func(context.Context) (*StatusResponse, error)
}

func (s stubBillingService) CreateCheckoutSession(ctx context.Context) (*CheckoutSessionResponse, error) {
	if s.createCheckoutSession != nil {
		return s.createCheckoutSession(ctx)
	}
	return &CheckoutSessionResponse{URL: "https://checkout.stripe.test/session"}, nil
}

func (s stubBillingService) CreateCustomerPortalSession(ctx context.Context, destination PortalReturnDestination) (*CustomerPortalSessionResponse, error) {
	if s.createCustomerPortalSession != nil {
		return s.createCustomerPortalSession(ctx, destination)
	}
	return &CustomerPortalSessionResponse{URL: "https://billing.stripe.test/session"}, nil
}

func (s stubBillingService) CreateSubscriptionCancelPortalSession(ctx context.Context) (*CustomerPortalSessionResponse, error) {
	if s.createSubscriptionCancelPortalSession != nil {
		return s.createSubscriptionCancelPortalSession(ctx)
	}
	return &CustomerPortalSessionResponse{URL: "https://billing.stripe.test/cancel-session"}, nil
}

func (s stubBillingService) CurrentStatus(ctx context.Context) (*StatusResponse, error) {
	if s.currentStatus != nil {
		return s.currentStatus(ctx)
	}
	return &StatusResponse{FeatureKey: FeatureKeyAIChatbot}, nil
}

func (s stubBillingService) HandleWebhook(context.Context, []byte, string) error { return nil }

const webhookTestSecret = "whsec_test"

func postWebhook(handler *Handler, payload []byte, secret string, timestamp time.Time) *httptest.ResponseRecorder {
	signed := webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: payload, Secret: secret, Timestamp: timestamp})
	req := httptest.NewRequest(http.MethodPost, "/stripe/webhook", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", signed.Header)
	rec := httptest.NewRecorder()
	handler.Webhook(rec, req)
	return rec
}

func webhookPayload(t *testing.T, eventID, eventType string, object json.RawMessage) []byte {
	t.Helper()
	payload, err := json.Marshal(map[string]any{
		"object": "event", "id": eventID, "type": eventType, "created": time.Now().Unix(),
		"data": map[string]any{"object": object},
	})
	require.NoError(t, err)
	return payload
}

func TestHandlerWebhook_RejectsInvalidDeliveries(t *testing.T) {
	const checkout = "checkout.session.completed"
	valid := webhookPayload(t, "evt_valid", checkout, json.RawMessage(`{"id":"cs_123","client_reference_id":"user-123","customer":"cus_123"}`))
	for _, tc := range []struct {
		name, secret, message string
		payload               []byte
		age                   time.Duration
		validEnvelope         bool
	}{
		{"wrong signing secret", "wrong_secret", "unauthorized", valid, 0, false},
		{"stale timestamp", webhookTestSecret, "failed to process stripe webhook", valid, 10 * time.Minute, false},
		{"invalid JSON", webhookTestSecret, "failed to process stripe webhook", []byte(`{"private":"billing-data"`), 0, false},
		{"missing event ID", webhookTestSecret, "failed to process stripe webhook", webhookPayload(t, "", checkout, json.RawMessage(`{}`)), 0, false},
		{"missing data", webhookTestSecret, "failed to process stripe webhook", []byte(`{"object":"event","id":"evt_valid","type":"checkout.session.completed"}`), 0, false},
		{"invalid object fields", webhookTestSecret, "failed to process stripe webhook", webhookPayload(t, "evt_valid", checkout, json.RawMessage(`{"customer":123,"private":"billing-data"}`)), 0, true},
		{"missing subscription status", webhookTestSecret, "failed to process stripe webhook", webhookPayload(t, "evt_valid", "customer.subscription.updated", json.RawMessage(`{"id":"sub_123","customer":"cus_123"}`)), 0, true},
		{"null subscription item", webhookTestSecret, "failed to process stripe webhook", webhookPayload(t, "evt_valid", "customer.subscription.updated", json.RawMessage(`{"id":"sub_123","customer":"cus_123","status":"active","items":{"data":[null]}}`)), 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			logger := slog.New(slog.NewJSONHandler(&logs, nil))
			repo := new(mockRepository)
			if tc.validEnvelope {
				repo.On("HasProcessedWebhookEvent", mock.Anything, "evt_valid").Return(false, nil).Once()
			}
			handler := NewHandler(logger, NewService(logger, repo, "", webhookTestSecret, "price_premium", "", 30))
			rec := postWebhook(handler, tc.payload, tc.secret, time.Now().Add(-tc.age))
			require.Equal(t, http.StatusBadRequest, rec.Code)
			require.JSONEq(t, `{"message":"`+tc.message+`"}`, rec.Body.String())
			require.NotContains(t, logs.String(), "billing-data")
			repo.AssertExpectations(t)
		})
	}
}

func TestHandlerWebhook_OutOfOrderAndDuplicateDelivery(t *testing.T) {
	const subscription = "customer.subscription.deleted"
	const checkout = "checkout.session.completed"
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := new(mockRepository)
	handler := NewHandler(logger, NewService(logger, repo, "", webhookTestSecret, "price_premium", "", 30))
	post := func(payload []byte) *httptest.ResponseRecorder {
		return postWebhook(handler, payload, webhookTestSecret, time.Now())
	}
	sub := webhookPayload(t, "evt_sub", subscription, json.RawMessage(`{"id":"sub_123","customer":"cus_123","status":"canceled"}`))
	co := webhookPayload(t, "evt_checkout", checkout, json.RawMessage(`{"id":"cs_123","client_reference_id":"user-123","customer":"cus_123"}`))

	repo.On("HasProcessedWebhookEvent", mock.Anything, "evt_sub").Return(false, nil).Times(3)
	repo.On("GetStripeCustomerUserIDByCustomerID", mock.Anything, "cus_123").Return("", errors.New("database unavailable")).Once()
	repo.On("GetStripeCustomerUserIDByCustomerID", mock.Anything, "cus_123").Return("", pgx.ErrNoRows).Once()
	failed := post(sub)
	require.Equal(t, http.StatusInternalServerError, failed.Code, "database outage must retry")
	require.JSONEq(t, `{"message":"failed to process stripe webhook"}`, failed.Body.String())
	require.Equal(t, http.StatusInternalServerError, post(sub).Code, "unmapped customer can arrive later")

	repo.On("HasProcessedWebhookEvent", mock.Anything, "evt_checkout").Return(false, nil).Once()
	repo.On("UpsertStripeCustomer", mock.Anything, "user-123", "cus_123").Return(db.StripeCustomers{}, nil).Once()
	repo.On("MarkWebhookEventProcessed", mock.Anything, "evt_checkout", checkout).Return(nil).Once()
	require.Equal(t, http.StatusOK, post(co).Code)

	repo.On("GetStripeCustomerUserIDByCustomerID", mock.Anything, "cus_123").Return("user-123", nil).Once()
	repo.On("UpsertSubscriptionFromWebhook", mock.Anything, mock.MatchedBy(func(snapshot StripeSubscriptionSnapshot) bool {
		return snapshot.UserID == "user-123" && snapshot.StripeSubscriptionID == "sub_123" && snapshot.Status == "canceled"
	})).Return(db.StripeSubscriptions{}, nil).Once()
	repo.On("MarkWebhookEventProcessed", mock.Anything, "evt_sub", subscription).Return(nil).Once()
	require.Equal(t, http.StatusOK, post(sub).Code)

	repo.On("HasProcessedWebhookEvent", mock.Anything, "evt_sub").Return(true, nil).Once()
	require.Equal(t, http.StatusOK, post(sub).Code)
	repo.AssertExpectations(t)
}

func TestHandlerWebhook_AcknowledgesTerminalDeliveryOnce(t *testing.T) {
	const checkout = "checkout.session.completed"
	for _, tc := range []struct{ name, object, reason string }{
		{"deleted account", `{"id":"cs_123","client_reference_id":"user-123","customer":"cus_123"}`, "account_deleted"},
		{"no FitTrack reference", `{"id":"cs_123","customer":"cus_123"}`, "checkout_user_missing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			logger := slog.New(slog.NewJSONHandler(&logs, nil))
			repo := new(mockRepository)
			handler := NewHandler(logger, NewService(logger, repo, "", webhookTestSecret, "price_premium", "", 30))
			payload := webhookPayload(t, "evt_terminal", checkout, json.RawMessage(tc.object))
			repo.On("HasProcessedWebhookEvent", mock.Anything, "evt_terminal").Return(false, nil).Once()
			if tc.reason == "account_deleted" {
				repo.On("UpsertStripeCustomer", mock.Anything, "user-123", "cus_123").Return(db.StripeCustomers{}, ErrBillingAccountDeleted).Once()
			}
			repo.On("MarkWebhookEventProcessed", mock.Anything, "evt_terminal", checkout).Return(nil).Once()
			require.Equal(t, http.StatusOK, postWebhook(handler, payload, webhookTestSecret, time.Now()).Code)
			repo.On("HasProcessedWebhookEvent", mock.Anything, "evt_terminal").Return(true, nil).Once()
			require.Equal(t, http.StatusOK, postWebhook(handler, payload, webhookTestSecret, time.Now()).Code)
			var entry map[string]any
			require.NoError(t, json.Unmarshal(logs.Bytes(), &entry), "one warning across both deliveries")
			assert.Equal(t, "WARN", entry["level"])
			assert.Equal(t, "evt_terminal", entry["event_id"])
			assert.Equal(t, checkout, entry["event_type"])
			assert.Equal(t, tc.reason, entry["reason"])
			repo.AssertExpectations(t)
		})
	}
}

func TestHandlerCreateCustomerPortalSession_NotConfiguredReturns503(t *testing.T) {
	handler := NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)), stubBillingService{
		createCustomerPortalSession: func(context.Context, PortalReturnDestination) (*CustomerPortalSessionResponse, error) {
			return nil, ErrBillingNotConfigured
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/billing/customer-portal-session", nil)
	rr := httptest.NewRecorder()

	handler.CreateCustomerPortalSession(rr, req)

	require.Equal(t, http.StatusServiceUnavailable, rr.Code)
	assert.Contains(t, rr.Body.String(), "billing is not configured")
}

func TestHandlerCreateCustomerPortalSession_MissingCustomerReturns404(t *testing.T) {
	handler := NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)), stubBillingService{
		createCustomerPortalSession: func(context.Context, PortalReturnDestination) (*CustomerPortalSessionResponse, error) {
			return nil, ErrBillingCustomerMissing
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/billing/customer-portal-session", nil)
	rr := httptest.NewRecorder()

	handler.CreateCustomerPortalSession(rr, req)

	require.Equal(t, http.StatusNotFound, rr.Code)
	assert.Contains(t, rr.Body.String(), "billing customer was not found")
}

func TestHandlerCreateSubscriptionCancelPortalSession_ReturnsPortalURL(t *testing.T) {
	handler := NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)), stubBillingService{})
	req := httptest.NewRequest(http.MethodPost, "/api/billing/subscription-cancel-portal-session", nil)
	rr := httptest.NewRecorder()

	handler.CreateSubscriptionCancelPortalSession(rr, req)

	require.Equal(t, http.StatusOK, rr.Code)
	assert.JSONEq(t, `{"url":"https://billing.stripe.test/cancel-session"}`, rr.Body.String())
}

func TestHandlerCreateSubscriptionCancelPortalSession_NotCancelableReturns409(t *testing.T) {
	handler := NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)), stubBillingService{
		createSubscriptionCancelPortalSession: func(context.Context) (*CustomerPortalSessionResponse, error) {
			return nil, ErrBillingSubscriptionNotCancelable
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/billing/subscription-cancel-portal-session", nil)
	rr := httptest.NewRecorder()

	handler.CreateSubscriptionCancelPortalSession(rr, req)

	require.Equal(t, http.StatusConflict, rr.Code)
	assert.Contains(t, rr.Body.String(), "billing subscription cannot be canceled")
}
