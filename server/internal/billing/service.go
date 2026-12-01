package billing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/stripe/stripe-go/v83"
	portalsession "github.com/stripe/stripe-go/v83/billingportal/session"
	"github.com/stripe/stripe-go/v83/checkout/session"
	"github.com/stripe/stripe-go/v83/customer"
	stripesubscription "github.com/stripe/stripe-go/v83/subscription"
	"github.com/stripe/stripe-go/v83/webhook"
)

var errInvalidWebhook = errors.New("invalid stripe webhook")

type Service struct {
	logger                *slog.Logger
	repo                  Repository
	stripeSecretKey       string
	webhookSecret         string
	premiumPriceID        string
	appBaseURL            string
	trialPromptCap        int32
	createCustomer        func(*stripe.CustomerParams) (*stripe.Customer, error)
	createCheckoutSession func(*stripe.CheckoutSessionParams) (*stripe.CheckoutSession, error)
	createPortalSession   func(*stripe.BillingPortalSessionParams) (*stripe.BillingPortalSession, error)
	cancelSubscription    func(string, *stripe.SubscriptionCancelParams) (*stripe.Subscription, error)
	constructEvent        func([]byte, string, string) (stripe.Event, error)
}

type PortalReturnDestination string

const (
	PortalReturnChat     PortalReturnDestination = "chat"
	PortalReturnSettings PortalReturnDestination = "settings"
)

func NewService(logger *slog.Logger, repo Repository, stripeSecretKey string, webhookSecret string, premiumPriceID string, appBaseURL string, trialPromptCap int) *Service {
	key := strings.TrimSpace(stripeSecretKey)
	backend := stripe.GetBackend(stripe.APIBackend)
	// Use the same resource clients as the package functions, with a service-local key.
	// This preserves the SDK's existing parameters and wire behavior.
	customers := customer.Client{B: backend, Key: key}
	checkoutSessions := session.Client{B: backend, Key: key}
	portalSessions := portalsession.Client{B: backend, Key: key}
	subscriptions := stripesubscription.Client{B: backend, Key: key}
	return &Service{
		logger:                logger,
		repo:                  repo,
		stripeSecretKey:       key,
		webhookSecret:         strings.TrimSpace(webhookSecret),
		premiumPriceID:        strings.TrimSpace(premiumPriceID),
		appBaseURL:            strings.TrimRight(strings.TrimSpace(appBaseURL), "/"),
		trialPromptCap:        int32(trialPromptCap),
		createCustomer:        customers.New,
		createCheckoutSession: checkoutSessions.New,
		createPortalSession:   portalSessions.New,
		cancelSubscription:    subscriptions.Cancel,
		constructEvent: func(payload []byte, header string, secret string) (stripe.Event, error) {
			return webhook.ConstructEventWithOptions(payload, header, secret, webhook.ConstructEventOptions{
				IgnoreAPIVersionMismatch: true,
			})
		},
	}
}

func (s *Service) CreateCheckoutSession(ctx context.Context) (*CheckoutSessionResponse, error) {
	if !s.configuredForCheckout() {
		return nil, ErrBillingNotConfigured
	}

	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}

	customerID, err := s.ensureStripeCustomer(ctx, userID)
	if err != nil {
		return nil, err
	}

	params := &stripe.CheckoutSessionParams{
		Mode:                    stripe.String(string(stripe.CheckoutSessionModeSubscription)),
		Customer:                stripe.String(customerID),
		ClientReferenceID:       stripe.String(userID),
		SuccessURL:              stripe.String(s.appBaseURL + "/chat?checkout=success"),
		CancelURL:               stripe.String(s.appBaseURL + "/chat?checkout=cancelled"),
		PaymentMethodCollection: stripe.String(string(stripe.CheckoutSessionPaymentMethodCollectionAlways)),
		LineItems: []*stripe.CheckoutSessionLineItemParams{
			{
				Price:    stripe.String(s.premiumPriceID),
				Quantity: stripe.Int64(1),
			},
		},
		SubscriptionData: &stripe.CheckoutSessionSubscriptionDataParams{
			TrialPeriodDays: stripe.Int64(7),
			Metadata: map[string]string{
				"fittrack_user_id": userID,
				"feature_key":      FeatureKeyAIChatbot,
			},
		},
		Metadata: map[string]string{
			"fittrack_user_id": userID,
			"feature_key":      FeatureKeyAIChatbot,
		},
	}

	checkoutSession, err := s.createCheckoutSession(params)
	if err != nil {
		return nil, fmt.Errorf("create stripe checkout session: %w", err)
	}
	if strings.TrimSpace(checkoutSession.URL) == "" {
		return nil, fmt.Errorf("stripe checkout session did not include a hosted url")
	}

	return &CheckoutSessionResponse{URL: checkoutSession.URL}, nil
}

func (s *Service) CreateCustomerPortalSession(ctx context.Context, destination PortalReturnDestination) (*CustomerPortalSessionResponse, error) {
	if !s.configuredForPortal() {
		return nil, ErrBillingNotConfigured
	}

	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}
	customerID, err := s.existingStripeCustomer(ctx, userID)
	if err != nil {
		return nil, err
	}

	portalSession, err := s.createPortalSession(&stripe.BillingPortalSessionParams{
		Customer:  stripe.String(customerID),
		ReturnURL: stripe.String(s.portalReturnURL(destination)),
	})
	if err != nil {
		return nil, fmt.Errorf("create stripe billing portal session: %w", err)
	}
	if strings.TrimSpace(portalSession.URL) == "" {
		return nil, fmt.Errorf("stripe billing portal session did not include a hosted url")
	}

	return &CustomerPortalSessionResponse{URL: portalSession.URL}, nil
}

func (s *Service) portalReturnURL(destination PortalReturnDestination) string {
	if destination == PortalReturnSettings {
		return s.appBaseURL + "/settings"
	}
	return s.appBaseURL + "/chat?billing=portal-return"
}

func (s *Service) CreateSubscriptionCancelPortalSession(ctx context.Context) (*CustomerPortalSessionResponse, error) {
	if !s.configuredForPortal() {
		return nil, ErrBillingNotConfigured
	}

	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}

	subscription, err := s.currentCancelableSubscription(ctx, userID)
	if err != nil {
		return nil, err
	}
	customerID, err := s.existingStripeCustomer(ctx, userID)
	if err != nil {
		return nil, err
	}

	portalSession, err := s.createPortalSession(&stripe.BillingPortalSessionParams{
		Customer:  stripe.String(customerID),
		ReturnURL: stripe.String(s.appBaseURL + "/chat?billing=portal-return"),
		FlowData: &stripe.BillingPortalSessionFlowDataParams{
			Type: stripe.String(string(stripe.BillingPortalSessionFlowTypeSubscriptionCancel)),
			AfterCompletion: &stripe.BillingPortalSessionFlowDataAfterCompletionParams{
				Type: stripe.String(string(stripe.BillingPortalSessionFlowAfterCompletionTypeRedirect)),
				Redirect: &stripe.BillingPortalSessionFlowDataAfterCompletionRedirectParams{
					ReturnURL: stripe.String(s.appBaseURL + "/chat?billing=cancelled"),
				},
			},
			SubscriptionCancel: &stripe.BillingPortalSessionFlowDataSubscriptionCancelParams{
				Subscription: stripe.String(subscription.StripeSubscriptionID),
			},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("create stripe subscription cancellation portal session: %w", err)
	}
	if strings.TrimSpace(portalSession.URL) == "" {
		return nil, fmt.Errorf("stripe subscription cancellation portal session did not include a hosted url")
	}

	return &CustomerPortalSessionResponse{URL: portalSession.URL}, nil
}

func (s *Service) CurrentStatus(ctx context.Context) (*StatusResponse, error) {
	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}

	resp := &StatusResponse{
		FeatureKey: FeatureKeyAIChatbot,
	}

	subscription, err := s.repo.GetCurrentSubscriptionByUserID(ctx, userID)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return resp, nil
	case err != nil:
		return nil, fmt.Errorf("get current billing subscription: %w", err)
	}

	resp.HasAccess = s.subscriptionRowGrantsAccess(subscription) && subscriptionAccessPeriodOpen(subscription, time.Now().UTC())
	resp.Subscription = subscriptionView(subscription)

	if statusConsumesTrialPrompts(subscription.Status) {
		resp.TrialUsage = &TrialUsageView{Limit: s.trialPromptCap}
		usage, err := s.repo.GetTrialPromptUsage(ctx, userID, subscription.StripeSubscriptionID)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
		case err != nil:
			return nil, fmt.Errorf("get trial prompt usage: %w", err)
		default:
			resp.TrialUsage.Used = usage.PromptCount
		}
	}

	return resp, nil
}

func (s *Service) CancelCurrentSubscriptionImmediately(ctx context.Context) error {
	userID, err := currentUserID(ctx)
	if err != nil {
		return err
	}

	subscription, err := s.repo.GetCurrentSubscriptionByUserID(ctx, userID)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return nil
	case err != nil:
		return fmt.Errorf("get current billing subscription: %w", err)
	}

	if !statusCanBeCanceledImmediately(subscription.Status) {
		return nil
	}
	if strings.TrimSpace(s.stripeSecretKey) == "" {
		return ErrBillingNotConfigured
	}

	_, err = s.cancelSubscription(subscription.StripeSubscriptionID, &stripe.SubscriptionCancelParams{})
	if err != nil {
		return fmt.Errorf("cancel stripe subscription: %w", err)
	}
	return nil
}

func (s *Service) HandleWebhook(ctx context.Context, payload []byte, signatureHeader string) error {
	if strings.TrimSpace(s.webhookSecret) == "" {
		return ErrBillingNotConfigured
	}

	event, err := s.constructEvent(payload, signatureHeader, s.webhookSecret)
	if err != nil {
		return fmt.Errorf("%w: verify stripe event: %w", errInvalidWebhook, err)
	}
	if strings.TrimSpace(event.ID) == "" || strings.TrimSpace(string(event.Type)) == "" ||
		event.Data == nil || len(event.Data.Raw) == 0 {
		return fmt.Errorf("%w: event id, type and data object are required", errInvalidWebhook)
	}

	processed, err := s.repo.HasProcessedWebhookEvent(ctx, event.ID)
	if err != nil {
		return fmt.Errorf("check stripe webhook idempotency: %w", err)
	}
	if processed {
		return nil
	}

	var terminalReason string
	switch err := s.applyWebhookEvent(ctx, event); {
	case err == nil:
	case errors.Is(err, ErrBillingAccountDeleted):
		terminalReason = "account_deleted"
	case errors.Is(err, ErrStripeUserMissing):
		terminalReason = "checkout_user_missing"
	default:
		return err
	}

	if err := s.repo.MarkWebhookEventProcessed(ctx, event.ID, string(event.Type)); err != nil {
		return fmt.Errorf("mark stripe webhook processed: %w", err)
	}
	if terminalReason != "" {
		s.logger.WarnContext(ctx, "acknowledged terminal stripe webhook",
			"event_id", event.ID, "event_type", string(event.Type), "reason", terminalReason)
	}
	return nil
}

func (s *Service) applyWebhookEvent(ctx context.Context, event stripe.Event) error {
	switch event.Type {
	case "checkout.session.completed":
		var checkoutSession stripe.CheckoutSession
		if err := json.Unmarshal(event.Data.Raw, &checkoutSession); err != nil {
			return fmt.Errorf("%w: decode stripe checkout session: %w", errInvalidWebhook, err)
		}
		return s.recordCheckoutCustomer(ctx, checkoutSession)
	case "customer.subscription.created",
		"customer.subscription.updated",
		"customer.subscription.deleted":
		var subscription stripe.Subscription
		if err := json.Unmarshal(event.Data.Raw, &subscription); err != nil {
			return fmt.Errorf("%w: decode stripe subscription: %w", errInvalidWebhook, err)
		}
		return s.applySubscriptionEvent(ctx, subscription, unixPtr(event.Created))
	default:
		s.logger.Debug("ignoring unsupported stripe webhook event", "event_type", event.Type, "event_id", event.ID)
		return nil
	}
}

func (s *Service) applySubscriptionEvent(ctx context.Context, subscription stripe.Subscription, eventCreatedAt *time.Time) error {
	if subscription.Items != nil && len(subscription.Items.Data) > 0 && subscription.Items.Data[0] == nil {
		return fmt.Errorf("%w: subscription item must not be null", errInvalidWebhook)
	}
	snapshot := subscriptionSnapshot(subscription)
	snapshot.StripeEventCreatedAt = eventCreatedAt
	if err := validateSnapshot(snapshot); err != nil {
		return fmt.Errorf("%w: %w", errInvalidWebhook, err)
	}
	if snapshot.UserID == "" {
		// A missing mapping is not proof of deletion. Even a subscription.deleted
		// event can arrive before checkout has recorded the customer.
		customerUserID, err := s.repo.GetStripeCustomerUserIDByCustomerID(ctx, snapshot.StripeCustomerID)
		if err != nil {
			return fmt.Errorf("find user for stripe customer: %w", err)
		}
		snapshot.UserID = strings.TrimSpace(customerUserID)
		if snapshot.UserID == "" {
			return errors.New("stripe customer mapping has no user id")
		}
	}
	snapshot.GrantAIChatAccess = s.snapshotGrantsAccess(snapshot)
	_, err := s.repo.UpsertSubscriptionFromWebhook(ctx, snapshot)
	return err
}

func (s *Service) recordCheckoutCustomer(ctx context.Context, checkoutSession stripe.CheckoutSession) error {
	if strings.TrimSpace(checkoutSession.ID) == "" {
		return fmt.Errorf("%w: checkout session id is required", errInvalidWebhook)
	}
	if checkoutSession.Customer == nil || strings.TrimSpace(checkoutSession.Customer.ID) == "" {
		return fmt.Errorf("%w: %w", errInvalidWebhook, ErrStripeCustomerMissing)
	}
	userID := strings.TrimSpace(checkoutSession.ClientReferenceID)
	if userID == "" {
		userID = strings.TrimSpace(checkoutSession.Metadata["fittrack_user_id"])
	}
	if userID == "" {
		// FitTrack sets both references at checkout creation. A replay of this
		// immutable event cannot provide the missing association.
		return ErrStripeUserMissing
	}

	_, err := s.repo.UpsertStripeCustomer(ctx, userID, strings.TrimSpace(checkoutSession.Customer.ID))
	return err
}

func (s *Service) ensureStripeCustomer(ctx context.Context, userID string) (string, error) {
	row, err := s.repo.GetStripeCustomerByUserID(ctx, userID)
	switch {
	case err == nil:
		return row.StripeCustomerID, nil
	case errors.Is(err, pgx.ErrNoRows):
	default:
		return "", fmt.Errorf("get stripe customer: %w", err)
	}

	customer, err := s.createCustomer(&stripe.CustomerParams{
		Metadata: map[string]string{
			"fittrack_user_id": userID,
		},
	})
	if err != nil {
		return "", fmt.Errorf("create stripe customer: %w", err)
	}
	if strings.TrimSpace(customer.ID) == "" {
		return "", fmt.Errorf("stripe customer did not include an id")
	}

	if _, err := s.repo.UpsertStripeCustomer(ctx, userID, customer.ID); err != nil {
		return "", fmt.Errorf("save stripe customer: %w", err)
	}

	return customer.ID, nil
}

func (s *Service) existingStripeCustomer(ctx context.Context, userID string) (string, error) {
	row, err := s.repo.GetStripeCustomerByUserID(ctx, userID)
	switch {
	case err == nil:
	case errors.Is(err, pgx.ErrNoRows):
		return "", ErrBillingCustomerMissing
	default:
		return "", fmt.Errorf("get stripe customer: %w", err)
	}

	customerID := strings.TrimSpace(row.StripeCustomerID)
	if customerID == "" {
		return "", ErrBillingCustomerMissing
	}

	return customerID, nil
}

func (s *Service) currentCancelableSubscription(ctx context.Context, userID string) (db.StripeSubscriptions, error) {
	subscription, err := s.repo.GetCurrentSubscriptionByUserID(ctx, userID)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return db.StripeSubscriptions{}, ErrBillingSubscriptionMissing
	case err != nil:
		return db.StripeSubscriptions{}, fmt.Errorf("get current billing subscription: %w", err)
	}

	if !s.subscriptionRowGrantsAccess(subscription) ||
		!subscriptionAccessPeriodOpen(subscription, time.Now().UTC()) ||
		subscriptionCancelScheduled(subscription) {
		return db.StripeSubscriptions{}, ErrBillingSubscriptionNotCancelable
	}

	return subscription, nil
}

func (s *Service) configuredForCheckout() bool {
	return strings.TrimSpace(s.stripeSecretKey) != "" &&
		strings.TrimSpace(s.premiumPriceID) != "" &&
		strings.TrimSpace(s.appBaseURL) != ""
}

func (s *Service) configuredForPortal() bool {
	return strings.TrimSpace(s.stripeSecretKey) != "" &&
		strings.TrimSpace(s.appBaseURL) != ""
}

func subscriptionSnapshot(subscription stripe.Subscription) StripeSubscriptionSnapshot {
	userID := strings.TrimSpace(subscription.Metadata["fittrack_user_id"])
	priceID := ""
	var currentPeriodStart *time.Time
	var currentPeriodEnd *time.Time
	if subscription.Items != nil && len(subscription.Items.Data) > 0 {
		item := subscription.Items.Data[0]
		if item.Price != nil {
			priceID = strings.TrimSpace(item.Price.ID)
		}
		currentPeriodStart = unixPtr(item.CurrentPeriodStart)
		currentPeriodEnd = unixPtr(item.CurrentPeriodEnd)
	}

	customerID := ""
	if subscription.Customer != nil {
		customerID = strings.TrimSpace(subscription.Customer.ID)
	}

	return StripeSubscriptionSnapshot{
		StripeSubscriptionID: strings.TrimSpace(subscription.ID),
		UserID:               userID,
		StripeCustomerID:     customerID,
		StripePriceID:        priceID,
		Status:               string(subscription.Status),
		CancelAtPeriodEnd:    subscription.CancelAtPeriodEnd,
		CancelAt:             unixPtr(subscription.CancelAt),
		CurrentPeriodStart:   currentPeriodStart,
		CurrentPeriodEnd:     currentPeriodEnd,
		TrialStart:           unixPtr(subscription.TrialStart),
		TrialEnd:             unixPtr(subscription.TrialEnd),
	}
}

func validateSnapshot(snapshot StripeSubscriptionSnapshot) error {
	if strings.TrimSpace(snapshot.StripeSubscriptionID) == "" {
		return fmt.Errorf("stripe subscription id is required")
	}
	if strings.TrimSpace(snapshot.StripeCustomerID) == "" {
		return ErrStripeCustomerMissing
	}
	if snapshot.StripeEventCreatedAt == nil || snapshot.StripeEventCreatedAt.IsZero() {
		return fmt.Errorf("stripe event created time is required")
	}
	if strings.TrimSpace(snapshot.Status) == "" {
		return fmt.Errorf("stripe subscription status is required")
	}
	return nil
}

func (s *Service) snapshotGrantsAccess(snapshot StripeSubscriptionSnapshot) bool {
	if !statusAllowsAccess(snapshot.Status) || strings.TrimSpace(snapshot.StripePriceID) != s.premiumPriceID {
		return false
	}

	accessEnd := subscriptionAccessEnd(snapshot.CancelAt, snapshot.CurrentPeriodEnd)
	return accessEnd == nil || accessEnd.After(time.Now().UTC())
}

func (s *Service) subscriptionRowGrantsAccess(subscription db.StripeSubscriptions) bool {
	return statusAllowsAccess(subscription.Status) && textFromPg(subscription.StripePriceID) == s.premiumPriceID
}

func subscriptionAccessPeriodOpen(subscription db.StripeSubscriptions, now time.Time) bool {
	accessEnd := subscriptionAccessEnd(
		timePtrFromPg(subscription.CancelAt),
		timePtrFromPg(subscription.CurrentPeriodEnd),
	)
	if accessEnd != nil && !accessEnd.After(now) {
		return false
	}
	return true
}

func subscriptionAccessEnd(cancelAt *time.Time, currentPeriodEnd *time.Time) *time.Time {
	switch {
	case cancelAt == nil || cancelAt.IsZero():
		return normalizedTimePtr(currentPeriodEnd)
	case currentPeriodEnd == nil || currentPeriodEnd.IsZero():
		return normalizedTimePtr(cancelAt)
	case cancelAt.Before(*currentPeriodEnd):
		return normalizedTimePtr(cancelAt)
	default:
		return normalizedTimePtr(currentPeriodEnd)
	}
}

func normalizedTimePtr(value *time.Time) *time.Time {
	if value == nil || value.IsZero() {
		return nil
	}
	t := value.UTC()
	return &t
}

func subscriptionView(row db.StripeSubscriptions) *SubscriptionView {
	return &SubscriptionView{
		StripeSubscriptionID:  row.StripeSubscriptionID,
		Status:                row.Status,
		CancellationScheduled: subscriptionCancelScheduled(row),
		AccessEndsAt: subscriptionAccessEnd(
			timePtrFromPg(row.CancelAt),
			timePtrFromPg(row.CurrentPeriodEnd),
		),
		TrialEnd: timePtrFromPg(row.TrialEnd),
	}
}

func subscriptionCancelScheduled(subscription db.StripeSubscriptions) bool {
	return subscription.CancelAtPeriodEnd || subscription.CancelAt.Valid
}

func unixPtr(value int64) *time.Time {
	if value <= 0 {
		return nil
	}
	t := time.Unix(value, 0).UTC()
	return &t
}

func timePtrFromPg(value pgtype.Timestamptz) *time.Time {
	if !value.Valid {
		return nil
	}
	t := value.Time.UTC()
	return &t
}

func textFromPg(value pgtype.Text) string {
	if !value.Valid {
		return ""
	}
	return strings.TrimSpace(value.String)
}

func currentUserID(ctx context.Context) (string, error) {
	userID, ok := user.Current(ctx)
	if !ok || userID == "" {
		return "", apperrors.NewUnauthorized("billing", "")
	}
	return userID, nil
}
