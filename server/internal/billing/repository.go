package billing

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Repository interface {
	checkoutStore
	webhookWrites
	WithCheckoutLock(ctx context.Context, userID string, run func(context.Context, checkoutStore, pgx.Tx) error) error
	GetTrialPromptUsage(ctx context.Context, userID string, stripeSubscriptionID string) (db.AiChatTrialPromptUsage, error)
	NeedsStripeTrialHistory(ctx context.Context, eventID string, snapshot StripeSubscriptionSnapshot) (bool, error)
	// ProcessWebhookEvent reports whether this delivery claimed and committed the event.
	ProcessWebhookEvent(ctx context.Context, eventID, eventType string, apply func(context.Context, webhookWrites) error) (bool, error)
}

type checkoutStore interface {
	ListStripeCustomersForDeletion(ctx context.Context, userID string) ([]db.ListStripeCustomersForDeletionRow, error)
	GetStripeCustomerByUserID(ctx context.Context, userID string) (db.StripeCustomers, error)
	UpsertStripeCustomer(ctx context.Context, userID string, stripeCustomerID string) (db.StripeCustomers, error)
	GetCurrentSubscriptionByUserID(ctx context.Context, userID string) (db.StripeSubscriptions, error)
}

type webhookWrites interface {
	GetStripeCustomerUserIDByCustomerID(ctx context.Context, stripeCustomerID string) (string, error)
	UpsertStripeCustomer(ctx context.Context, userID string, stripeCustomerID string) (db.StripeCustomers, error)
	UpsertSubscriptionFromWebhook(ctx context.Context, snapshot StripeSubscriptionSnapshot) (db.StripeSubscriptions, error)
}

type repository struct {
	logger  *slog.Logger
	queries *db.Queries
	pool    interface {
		BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error)
	}
	tx pgx.Tx
}

func NewRepository(logger *slog.Logger, queries *db.Queries, pool *pgxpool.Pool) Repository {
	return &repository{logger: logger, queries: queries, pool: pool}
}

func (r *repository) beginBillingWrite(ctx context.Context) (pgx.Tx, error) {
	if r.tx != nil {
		// Preserve rollback of stale snapshots without rolling back the event receipt.
		return r.tx.Begin(ctx)
	}
	return r.pool.BeginTx(ctx, pgx.TxOptions{})
}

// Serialize checkout and account deletion across API instances. The delete
// uses this transaction so a waiting checkout sees the committed deletion.
func (r *repository) WithCheckoutLock(ctx context.Context, userID string, run func(context.Context, checkoutStore, pgx.Tx) error) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin stripe checkout transaction: %w", err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('fittrack.stripe.checkout:' || $1::text, 0))", userID); err != nil {
		return fmt.Errorf("lock stripe checkout: %w", err)
	}
	if err := setCurrentUser(ctx, tx, userID); err != nil {
		return err
	}

	scoped := &repository{logger: r.logger, queries: r.queries.WithTx(tx), pool: r.pool, tx: tx}
	if _, err := scoped.queries.GetUserByUserID(ctx, userID); errors.Is(err, pgx.ErrNoRows) {
		return ErrBillingAccountDeleted
	} else if err != nil {
		return fmt.Errorf("check billing account: %w", err)
	}
	if err := run(ctx, scoped, tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit stripe checkout transaction: %w", err)
	}
	return nil
}

func (r *repository) ListStripeCustomersForDeletion(ctx context.Context, userID string) ([]db.ListStripeCustomersForDeletionRow, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	return r.queries.ListStripeCustomersForDeletion(ctx, userID)
}

func (r *repository) GetStripeCustomerByUserID(ctx context.Context, userID string) (db.StripeCustomers, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	return r.queries.GetStripeCustomerByUserID(ctx, userID)
}

func (r *repository) GetStripeCustomerUserIDByCustomerID(ctx context.Context, stripeCustomerID string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	return r.queries.GetStripeCustomerUserIDByCustomerID(ctx, stripeCustomerID)
}

func (r *repository) UpsertStripeCustomer(ctx context.Context, userID string, stripeCustomerID string) (db.StripeCustomers, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	tx, err := r.beginBillingWrite(ctx)
	if err != nil {
		return db.StripeCustomers{}, fmt.Errorf("begin stripe customer transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	if err := setCurrentUser(ctx, tx, userID); err != nil {
		return db.StripeCustomers{}, err
	}

	qtx := r.queries.WithTx(tx)
	_, err = qtx.GetBillingUserForUpdate(ctx, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		r.logger.Info("ignored stripe customer event for deleted user", "user_id", userID, "stripe_customer_id", stripeCustomerID)
		return db.StripeCustomers{}, ErrBillingAccountDeleted
	}
	if err != nil {
		return db.StripeCustomers{}, fmt.Errorf("get user for stripe customer: %w", err)
	}

	row, err := qtx.UpsertStripeCustomer(ctx, db.UpsertStripeCustomerParams{
		UserID:           userID,
		StripeCustomerID: stripeCustomerID,
	})
	if err != nil {
		return db.StripeCustomers{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return db.StripeCustomers{}, fmt.Errorf("commit stripe customer transaction: %w", err)
	}

	return row, nil
}

func (r *repository) GetCurrentSubscriptionByUserID(ctx context.Context, userID string) (db.StripeSubscriptions, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	return r.queries.GetCurrentStripeSubscriptionByUserID(ctx, userID)
}

// NeedsStripeTrialHistory ends its read transaction before the caller contacts
// Stripe. The webhook write path rechecks local history under the user lock.
func (r *repository) NeedsStripeTrialHistory(ctx context.Context, eventID string, snapshot StripeSubscriptionSnapshot) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	processed, err := r.queries.HasProcessedStripeWebhookEvent(ctx, eventID)
	if err != nil {
		return false, fmt.Errorf("check stripe webhook receipt before trial history lookup: %w", err)
	}
	if processed {
		return false, nil
	}

	userID := snapshot.UserID
	if userID == "" {
		userID, err = r.GetStripeCustomerUserIDByCustomerID(ctx, snapshot.StripeCustomerID)
		if errors.Is(err, pgx.ErrNoRows) {
			// Mapping may appear before the write transaction. Check Stripe so
			// that even then we do not admit an unverified trial.
			return true, nil
		}
		if err != nil {
			return false, fmt.Errorf("find user for stripe trial history: %w", err)
		}
	}

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return false, fmt.Errorf("begin stripe trial history read: %w", err)
	}
	defer tx.Rollback(ctx)
	if err := setCurrentUser(ctx, tx, userID); err != nil {
		return false, err
	}
	history, err := r.queries.WithTx(tx).GetStripeTrialHistory(ctx, db.GetStripeTrialHistoryParams{
		UserID: userID, StripeSubscriptionID: snapshot.StripeSubscriptionID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// Let the write path acknowledge the deleted account without Stripe.
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read local stripe trial history: %w", err)
	}
	return !history.HasOtherSubscription && !history.KnownTrial, nil
}

func (r *repository) UpsertSubscriptionFromWebhook(ctx context.Context, snapshot StripeSubscriptionSnapshot) (db.StripeSubscriptions, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.beginBillingWrite(ctx)
	if err != nil {
		return db.StripeSubscriptions{}, fmt.Errorf("begin stripe subscription transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	if err := setCurrentUser(ctx, tx, snapshot.UserID); err != nil {
		return db.StripeSubscriptions{}, err
	}

	qtx := r.queries.WithTx(tx)
	_, err = qtx.GetBillingUserForUpdate(ctx, snapshot.UserID)
	if errors.Is(err, pgx.ErrNoRows) {
		r.logger.Info("ignored stripe subscription event for deleted user", "user_id", snapshot.UserID, "stripe_subscription_id", snapshot.StripeSubscriptionID)
		return db.StripeSubscriptions{}, ErrBillingAccountDeleted
	}
	if err != nil {
		return db.StripeSubscriptions{}, fmt.Errorf("get user for stripe subscription: %w", err)
	}

	if _, err := qtx.UpsertStripeCustomer(ctx, db.UpsertStripeCustomerParams{
		UserID:           snapshot.UserID,
		StripeCustomerID: snapshot.StripeCustomerID,
	}); err != nil {
		return db.StripeSubscriptions{}, fmt.Errorf("upsert stripe customer from subscription: %w", err)
	}

	// Check under the account's row lock, before storing this snapshot. A
	// legacy checkout may still start a Stripe trial, but its new subscription
	// ID must not open another prompt budget. Updates to the original trial
	// must not exhaust its remaining allowance.
	var repeatTrial bool
	if statusConsumesTrialPrompts(snapshot.Status) {
		history, err := qtx.GetStripeTrialHistory(ctx, db.GetStripeTrialHistoryParams{
			UserID:               snapshot.UserID,
			StripeSubscriptionID: snapshot.StripeSubscriptionID,
		})
		if err != nil {
			return db.StripeSubscriptions{}, fmt.Errorf("check repeat stripe trial: %w", err)
		}
		repeatTrial = !history.KnownTrial && (history.HasOtherSubscription || snapshot.PriorTrialUsed)
	}

	row, err := qtx.UpsertStripeSubscription(ctx, db.UpsertStripeSubscriptionParams{
		StripeSubscriptionID: snapshot.StripeSubscriptionID,
		UserID:               snapshot.UserID,
		StripeCustomerID:     snapshot.StripeCustomerID,
		StripePriceID:        snapshot.StripePriceID,
		StripeEventCreatedAt: timePtrToPg(snapshot.StripeEventCreatedAt),
		Status:               snapshot.Status,
		CancelAtPeriodEnd:    snapshot.CancelAtPeriodEnd,
		CancelAt:             timePtrToPg(snapshot.CancelAt),
		CurrentPeriodStart:   timePtrToPg(snapshot.CurrentPeriodStart),
		CurrentPeriodEnd:     timePtrToPg(snapshot.CurrentPeriodEnd),
		TrialStart:           timePtrToPg(snapshot.TrialStart),
		TrialEnd:             timePtrToPg(snapshot.TrialEnd),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		r.logger.Debug("ignored stale stripe subscription event", "stripe_subscription_id", snapshot.StripeSubscriptionID)
		return db.StripeSubscriptions{}, nil
	}
	if err != nil {
		return db.StripeSubscriptions{}, fmt.Errorf("upsert stripe subscription: %w", err)
	}

	if repeatTrial {
		if err := qtx.ExhaustAIChatTrialPromptAllowance(ctx, db.ExhaustAIChatTrialPromptAllowanceParams{
			UserID:               snapshot.UserID,
			StripeSubscriptionID: snapshot.StripeSubscriptionID,
		}); err != nil {
			return db.StripeSubscriptions{}, fmt.Errorf("exhaust repeat trial prompt allowance: %w", err)
		}
	}

	if err := qtx.RevokeStripeFeatureAccess(ctx, db.RevokeStripeFeatureAccessParams{
		UserID:          snapshot.UserID,
		FeatureKey:      FeatureKeyAIChatbot,
		SourceReference: textToPg(snapshot.StripeSubscriptionID),
	}); err != nil {
		return db.StripeSubscriptions{}, fmt.Errorf("revoke previous stripe feature access: %w", err)
	}

	if snapshot.GrantAIChatAccess {
		if err := qtx.GrantStripeFeatureAccess(ctx, db.GrantStripeFeatureAccessParams{
			UserID:          snapshot.UserID,
			FeatureKey:      FeatureKeyAIChatbot,
			SourceReference: textToPg(snapshot.StripeSubscriptionID),
			Note:            textToPg("FitTrack premium AI chat"),
			ExpiresAt:       timePtrToPg(subscriptionAccessEnd(snapshot.CancelAt, snapshot.CurrentPeriodEnd)),
		}); err != nil {
			return db.StripeSubscriptions{}, fmt.Errorf("grant stripe feature access: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return db.StripeSubscriptions{}, fmt.Errorf("commit stripe subscription transaction: %w", err)
	}

	return row, nil
}

func (r *repository) ProcessWebhookEvent(ctx context.Context, eventID, eventType string, apply func(context.Context, webhookWrites) error) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return false, fmt.Errorf("begin stripe webhook transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	// Serialize same-ID deliveries across processes without changing the receipt
	// table's grants. READ COMMITTED lets the lookup after the lock see the prior
	// holder's committed receipt. Hash collisions only serialize unrelated events.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('fittrack.stripe.webhook:' || $1::text, 0))", eventID); err != nil {
		return false, fmt.Errorf("lock stripe webhook event: %w", err)
	}
	queries := r.queries.WithTx(tx)
	processed, err := queries.HasProcessedStripeWebhookEvent(ctx, eventID)
	if err != nil {
		return false, fmt.Errorf("check stripe webhook receipt: %w", err)
	}
	if processed {
		return false, nil
	}
	if err := queries.MarkStripeWebhookEventProcessed(ctx, db.MarkStripeWebhookEventProcessedParams{
		StripeEventID: eventID,
		EventType:     eventType,
	}); err != nil {
		return false, fmt.Errorf("claim stripe webhook event: %w", err)
	}

	scoped := &repository{logger: r.logger, queries: queries, pool: r.pool, tx: tx}
	if err := apply(ctx, scoped); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit stripe webhook event: %w", err)
	}
	return true, nil
}

func (r *repository) GetTrialPromptUsage(ctx context.Context, userID string, stripeSubscriptionID string) (db.AiChatTrialPromptUsage, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	return r.queries.GetAIChatTrialPromptUsage(ctx, db.GetAIChatTrialPromptUsageParams{
		UserID:               userID,
		StripeSubscriptionID: stripeSubscriptionID,
	})
}

func setCurrentUser(ctx context.Context, tx pgx.Tx, userID string) error {
	_, err := tx.Exec(ctx, "SELECT set_config('app.current_user_id', $1, true)", userID)
	if err != nil {
		return fmt.Errorf("set billing rls user: %w", err)
	}
	return nil
}

func timePtrToPg(value *time.Time) pgtype.Timestamptz {
	if value == nil || value.IsZero() {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: value.UTC(), Valid: true}
}

func textToPg(value string) pgtype.Text {
	if value == "" {
		return pgtype.Text{}
	}
	return pgtype.Text{String: value, Valid: true}
}

var _ Repository = (*repository)(nil)
