package billing

import (
	"context"
	"crypto/sha256"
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
	expireCheckoutSession func(string, *stripe.CheckoutSessionExpireParams) (*stripe.CheckoutSession, error)
	listCheckoutSessions  func(*stripe.CheckoutSessionListParams) *session.Iter
	listSubscriptions     func(*stripe.SubscriptionListParams) *stripesubscription.Iter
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
		expireCheckoutSession: checkoutSessions.Expire,
		listCheckoutSessions:  checkoutSessions.List,
		listSubscriptions:     subscriptions.List,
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

	var checkout *CheckoutSessionResponse
	err = s.repo.WithCheckoutLock(ctx, userID, func(ctx context.Context, store checkoutStore, _ pgx.Tx) error {
		var err error
		checkout, err = s.createCheckout(ctx, store, userID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return checkout, nil
}

func (s *Service) createCheckout(ctx context.Context, store checkoutStore, userID string) (*CheckoutSessionResponse, error) {
	// Local history follows the account even if its Stripe customer changes.
	current, err := store.GetCurrentSubscriptionByUserID(ctx, userID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("get account subscription history: %w", err)
	}
	hasHistory := err == nil
	unfinished := hasHistory && current.Status == subscriptionStatusIncomplete
	if hasHistory && !unfinished && !subscriptionEnded(current.Status) {
		return nil, ErrBillingSubscriptionExists
	}
	customerID, err := s.ensureStripeCustomer(ctx, store, userID)
	if err != nil {
		return nil, err
	}

	latest, err := s.retainLatestCheckout(ctx, customerID, userID)
	if err != nil {
		return nil, err
	}
	// List after sessions: a just-completed checkout can already have a
	// subscription even if its webhook hasn't arrived. Check every page.
	live, stripeHistory, err := s.customerSubscriptions(ctx, customerID)
	if err != nil {
		return nil, err
	}
	if unfinished || len(live) > 0 {
		// Checkout can wait on a bank confirmation after creating an incomplete
		// subscription. Its open page is the only place to finish that payment.
		for _, sub := range live {
			if sub.Status != stripe.SubscriptionStatusIncomplete {
				return nil, ErrBillingSubscriptionExists
			}
		}
		if latest == nil || latest.Status != stripe.CheckoutSessionStatusOpen || strings.TrimSpace(latest.URL) == "" {
			return nil, ErrBillingSubscriptionExists
		}
		return &CheckoutSessionResponse{URL: latest.URL}, nil
	}

	eligible := !hasHistory && !stripeHistory && (latest == nil || latest.Status != stripe.CheckoutSessionStatusComplete)
	var previousCheckoutID string
	if latest != nil {
		previousCheckoutID = latest.ID
		if latest.Status == stripe.CheckoutSessionStatusOpen {
			// Unmarked legacy sessions may offer a trial. Never reuse one for
			// a paid resubscription or change a trial retry's original params.
			trialSession := latest.Metadata["checkout_type"] != "paid"
			if trialSession == eligible {
				if strings.TrimSpace(latest.URL) == "" {
					return nil, errors.New("open stripe checkout session did not include a hosted url")
				}
				return &CheckoutSessionResponse{URL: latest.URL}, nil
			}
			if err := s.expireCheckout(ctx, latest.ID); err != nil {
				return nil, err
			}
		}
	}

	params := &stripe.CheckoutSessionParams{
		Params:                  stripe.Params{Context: ctx},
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

	kind := "paid"
	if eligible {
		kind = "trial"
		params.SubscriptionData.TrialPeriodDays = stripe.Int64(7)
	} else {
		params.Metadata["checkout_type"] = kind
	}
	// A timed-out POST can still succeed before its session is visible in
	// the list. Rotate the key only when a new attempt is needed.
	attempt := fmt.Sprintf("%q:%q:%q", customerID, previousCheckoutID, s.premiumPriceID)
	params.SetIdempotencyKey(fmt.Sprintf("fittrack-%s-checkout-%x", kind, sha256.Sum256([]byte(attempt))))
	checkoutSession, err := s.createCheckoutSession(params)
	if err != nil {
		return nil, fmt.Errorf("create stripe checkout session: %w", err)
	}
	if strings.TrimSpace(checkoutSession.URL) == "" {
		return nil, fmt.Errorf("stripe checkout session did not include a hosted url")
	}

	return &CheckoutSessionResponse{URL: checkoutSession.URL}, nil
}

// Stripe lists Checkout Sessions newest first. Include expired sessions so a
// replacement for an abandoned session gets a different idempotency key.
func (s *Service) retainLatestCheckout(ctx context.Context, customerID, userID string) (*stripe.CheckoutSession, error) {
	sessions := s.listCheckoutSessions(&stripe.CheckoutSessionListParams{
		ListParams: stripe.ListParams{Context: ctx, Limit: stripe.Int64(100)},
		Customer:   stripe.String(customerID),
	})
	var latest *stripe.CheckoutSession
	for sessions.Next() {
		checkout := sessions.CheckoutSession()
		if checkout.Mode != stripe.CheckoutSessionModeSubscription ||
			checkout.ClientReferenceID != userID || checkout.Metadata["feature_key"] != FeatureKeyAIChatbot {
			continue
		}
		if strings.TrimSpace(checkout.ID) == "" {
			return nil, errors.New("listed stripe checkout session did not include an id")
		}
		if latest == nil {
			latest = checkout
		} else if checkout.Status == stripe.CheckoutSessionStatusOpen {
			// Older URLs issued before paid retries were serialized can still be payable.
			if err := s.expireCheckout(ctx, checkout.ID); err != nil {
				return nil, err
			}
		}
	}
	if err := sessions.Err(); err != nil {
		return nil, fmt.Errorf("list stripe checkout sessions: %w", err)
	}
	return latest, nil
}

func (s *Service) expireCheckout(ctx context.Context, id string) error {
	if strings.TrimSpace(id) == "" {
		return errors.New("open stripe checkout session did not include an id")
	}
	_, err := s.expireCheckoutSession(id, &stripe.CheckoutSessionExpireParams{Params: stripe.Params{Context: ctx}})
	if err != nil {
		return fmt.Errorf("expire stripe checkout session: %w", err)
	}
	return nil
}

func (s *Service) customerHasSubscriptionHistory(ctx context.Context, customerID, excludeSubscriptionID string) (bool, error) {
	// A webhook can see its own subscription in the list.
	subscriptions := s.listSubscriptions(&stripe.SubscriptionListParams{
		ListParams: stripe.ListParams{Context: ctx, Limit: stripe.Int64(2)},
		Customer:   stripe.String(customerID),
		Status:     stripe.String("all"),
	})
	for subscriptions.Next() {
		if subscriptions.Subscription().ID != excludeSubscriptionID {
			return true, nil
		}
	}
	if err := subscriptions.Err(); err != nil {
		return false, fmt.Errorf("list stripe customer subscriptions: %w", err)
	}
	return false, nil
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
		Params:    stripe.Params{Context: ctx},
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
		Params:    stripe.Params{Context: ctx},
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
			resp.TrialUsage.Used = min(usage.PromptCount, s.trialPromptCap)
		}
	}

	return resp, nil
}

// WithBillingClosed keeps checkout excluded until the local deletion commits.
// Re-read Stripe on every attempt so a partial failure can be retried safely.
func (s *Service) WithBillingClosed(ctx context.Context, deleteLocal func(context.Context, pgx.Tx) error) error {
	userID, err := currentUserID(ctx)
	if err != nil {
		return err
	}
	return s.repo.WithCheckoutLock(ctx, userID, func(ctx context.Context, store checkoutStore, tx pgx.Tx) error {
		// A later webhook can replace the mapping while an earlier customer
		// still has a subscription. Check each recorded customer once.
		customers, err := store.ListStripeCustomersForDeletion(ctx, userID)
		if err != nil {
			return fmt.Errorf("list stripe customers for deletion: %w", err)
		}
		for _, customer := range customers {
			if err := s.closeCustomerBilling(ctx, customer); err != nil {
				return err
			}
		}
		return deleteLocal(ctx, tx)
	})
}

// A customer invisible to this key may still be billing elsewhere. Only
// tolerate this specific list error if no local subscription could still bill.
func canSkipMissingCustomer(err error, hasLiveSubscription bool) bool {
	var stripeErr *stripe.Error
	return !hasLiveSubscription && errors.As(err, &stripeErr) &&
		stripeErr.Code == stripe.ErrorCodeResourceMissing && stripeErr.Param == "customer"
}

func (s *Service) closeCustomerBilling(ctx context.Context, customer db.ListStripeCustomersForDeletionRow) error {
	customerID := customer.StripeCustomerID
	if s.stripeSecretKey == "" {
		return ErrBillingNotConfigured
	}
	if strings.TrimSpace(customerID) == "" {
		return ErrBillingCustomerMissing
	}
	// Collect all pages before expiring anything: mutations remove entries
	// from the open-session list. A concurrent completion makes expiration
	// fail, so deletion can retry and see the resulting subscription.
	sessions := s.listCheckoutSessions(&stripe.CheckoutSessionListParams{
		ListParams: stripe.ListParams{Context: ctx, Limit: stripe.Int64(100)},
		Customer:   stripe.String(customerID),
		Status:     stripe.String("open"),
	})
	var open []string
	for sessions.Next() {
		open = append(open, sessions.CheckoutSession().ID)
	}
	if err := sessions.Err(); err != nil {
		if canSkipMissingCustomer(err, customer.HasLiveSubscription) {
			return nil
		}
		return fmt.Errorf("list open stripe checkout sessions: %w", err)
	}
	for _, id := range open {
		if err := s.expireCheckout(ctx, id); err != nil {
			return err
		}
	}

	live, _, err := s.customerSubscriptions(ctx, customerID)
	if err != nil {
		if canSkipMissingCustomer(err, customer.HasLiveSubscription) {
			return nil
		}
		return err
	}
	for _, sub := range live {
		if _, err := s.cancelSubscription(sub.ID, &stripe.SubscriptionCancelParams{Params: stripe.Params{Context: ctx}}); err != nil {
			return fmt.Errorf("cancel stripe subscription: %w", err)
		}
	}
	return nil
}

// Include terminal subscriptions for trial eligibility, but never cancel them
// again. Finish pagination before mutating any subscriptions.
func (s *Service) customerSubscriptions(ctx context.Context, customerID string) (live []*stripe.Subscription, hasHistory bool, err error) {
	subscriptions := s.listSubscriptions(&stripe.SubscriptionListParams{
		ListParams: stripe.ListParams{Context: ctx, Limit: stripe.Int64(100)},
		Customer:   stripe.String(customerID),
		Status:     stripe.String("all"),
	})
	for subscriptions.Next() {
		hasHistory = true
		sub := subscriptions.Subscription()
		if subscriptionEnded(string(sub.Status)) {
			continue
		}
		if strings.TrimSpace(sub.ID) == "" {
			return nil, false, errors.New("stripe subscription did not include an id")
		}
		live = append(live, sub)
	}
	if err := subscriptions.Err(); err != nil {
		return nil, false, fmt.Errorf("list stripe customer subscriptions: %w", err)
	}
	return live, hasHistory, nil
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

	snapshot, decodeErr := decodeSubscriptionEvent(event)
	if snapshot != nil && statusConsumesTrialPrompts(snapshot.Status) {
		needsHistory, err := s.repo.NeedsStripeTrialHistory(ctx, event.ID, *snapshot)
		if err != nil {
			return err
		}
		if needsHistory {
			// Stripe may already know about a prior subscription whose webhook
			// has not arrived. Check before claiming the event so failures are retryable.
			snapshot.PriorTrialUsed, err = s.customerHasSubscriptionHistory(ctx, snapshot.StripeCustomerID, snapshot.StripeSubscriptionID)
			if err != nil {
				return err
			}
		}
	}

	var terminalReason string
	committed, err := s.repo.ProcessWebhookEvent(ctx, event.ID, string(event.Type), func(ctx context.Context, writes webhookWrites) error {
		if decodeErr != nil {
			return decodeErr
		}
		switch err := s.applyWebhookEvent(ctx, writes, event, snapshot); {
		case err == nil:
		case errors.Is(err, ErrBillingAccountDeleted):
			terminalReason = "account_deleted"
		case errors.Is(err, ErrStripeUserMissing):
			terminalReason = "checkout_user_missing"
		default:
			return err
		}
		return nil
	})
	if err != nil {
		return err
	}
	if committed && terminalReason != "" {
		s.logger.WarnContext(ctx, "acknowledged terminal stripe webhook",
			"event_id", event.ID, "event_type", string(event.Type), "reason", terminalReason)
	}
	return nil
}

func (s *Service) applyWebhookEvent(ctx context.Context, writes webhookWrites, event stripe.Event, snapshot *StripeSubscriptionSnapshot) error {
	if snapshot != nil {
		return s.applySubscriptionEvent(ctx, writes, *snapshot)
	}
	switch event.Type {
	case "checkout.session.completed":
		var checkoutSession stripe.CheckoutSession
		if err := json.Unmarshal(event.Data.Raw, &checkoutSession); err != nil {
			return fmt.Errorf("%w: decode stripe checkout session: %w", errInvalidWebhook, err)
		}
		return recordCheckoutCustomer(ctx, writes, checkoutSession)
	default:
		s.logger.Debug("ignoring unsupported stripe webhook event", "event_type", event.Type, "event_id", event.ID)
		return nil
	}
}

func decodeSubscriptionEvent(event stripe.Event) (*StripeSubscriptionSnapshot, error) {
	switch event.Type {
	case "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted":
	default:
		return nil, nil
	}
	var subscription stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &subscription); err != nil {
		return nil, fmt.Errorf("%w: decode stripe subscription: %w", errInvalidWebhook, err)
	}
	if subscription.Items != nil && len(subscription.Items.Data) > 0 && subscription.Items.Data[0] == nil {
		return nil, fmt.Errorf("%w: subscription item must not be null", errInvalidWebhook)
	}
	snapshot := subscriptionSnapshot(subscription)
	snapshot.StripeEventCreatedAt = unixPtr(event.Created)
	if err := validateSnapshot(snapshot); err != nil {
		return nil, fmt.Errorf("%w: %w", errInvalidWebhook, err)
	}
	return &snapshot, nil
}

func (s *Service) applySubscriptionEvent(ctx context.Context, writes webhookWrites, snapshot StripeSubscriptionSnapshot) error {
	if snapshot.UserID == "" {
		// A missing mapping is not proof of deletion. Even a subscription.deleted
		// event can arrive before checkout has recorded the customer.
		customerUserID, err := writes.GetStripeCustomerUserIDByCustomerID(ctx, snapshot.StripeCustomerID)
		if err != nil {
			return fmt.Errorf("find user for stripe customer: %w", err)
		}
		snapshot.UserID = strings.TrimSpace(customerUserID)
		if snapshot.UserID == "" {
			return errors.New("stripe customer mapping has no user id")
		}
	}
	snapshot.GrantAIChatAccess = s.snapshotGrantsAccess(snapshot)
	_, err := writes.UpsertSubscriptionFromWebhook(ctx, snapshot)
	return err
}

func recordCheckoutCustomer(ctx context.Context, writes webhookWrites, checkoutSession stripe.CheckoutSession) error {
	if strings.TrimSpace(checkoutSession.ID) == "" {
		return fmt.Errorf("%w: checkout session id is required", errInvalidWebhook)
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

	if checkoutSession.Customer == nil || strings.TrimSpace(checkoutSession.Customer.ID) == "" {
		return fmt.Errorf("%w: %w", errInvalidWebhook, ErrStripeCustomerMissing)
	}
	_, err := writes.UpsertStripeCustomer(ctx, userID, strings.TrimSpace(checkoutSession.Customer.ID))
	return err
}

func (s *Service) ensureStripeCustomer(ctx context.Context, store checkoutStore, userID string) (string, error) {
	row, err := store.GetStripeCustomerByUserID(ctx, userID)
	switch {
	case err == nil:
		return row.StripeCustomerID, nil
	case errors.Is(err, pgx.ErrNoRows):
	default:
		return "", fmt.Errorf("get stripe customer: %w", err)
	}

	params := &stripe.CustomerParams{
		Params: stripe.Params{Context: ctx},
		Metadata: map[string]string{
			"fittrack_user_id": userID,
		},
	}
	// Retry against the same Stripe customer if checkout fails before the
	// transaction can commit the mapping.
	params.SetIdempotencyKey(fmt.Sprintf("fittrack-customer-%x", sha256.Sum256([]byte(userID))))
	customer, err := s.createCustomer(params)
	if err != nil {
		return "", fmt.Errorf("create stripe customer: %w", err)
	}
	if strings.TrimSpace(customer.ID) == "" {
		return "", fmt.Errorf("stripe customer did not include an id")
	}

	if _, err := store.UpsertStripeCustomer(ctx, userID, customer.ID); err != nil {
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
	return statusAllowsAccess(subscription.Status) && db.TrimmedText(subscription.StripePriceID) == s.premiumPriceID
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

func currentUserID(ctx context.Context) (string, error) {
	userID, ok := user.Current(ctx)
	if !ok || userID == "" {
		return "", apperrors.NewUnauthorized("billing", "")
	}
	return userID, nil
}
