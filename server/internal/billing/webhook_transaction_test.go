package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/require"
)

const linkedCheckout = `{"id":"cs_123","client_reference_id":"user-123","customer":"cus_123"}`

func transactionTestDelivery(t *testing.T, pool *webhookTestPool, logger *slog.Logger, object string) func() int {
	t.Helper()
	// No unscoped DB handle: both the receipt and billing queries must use the transaction.
	repo := &repository{logger: logger, pool: pool, queries: db.New(nil)}
	handler := NewHandler(logger, NewService(logger, repo, "", webhookTestSecret, "", "", 30))
	payload := webhookPayload(t, "evt_tx", "checkout.session.completed", json.RawMessage(object))
	return func() int { return postWebhook(handler, payload, webhookTestSecret, time.Now()).Code }
}

func TestWebhookTransaction_RollsBackReceiptAndBillingChanges(t *testing.T) {
	for _, failure := range []string{"claim", "billing", "commit"} {
		t.Run(failure, func(t *testing.T) {
			pool := newWebhookTestPool()
			pool.failAt = failure
			post := transactionTestDelivery(t, pool, slog.New(slog.NewTextHandler(io.Discard, nil)), linkedCheckout)

			require.Equal(t, http.StatusInternalServerError, post())
			require.False(t, pool.receipt)
			require.Zero(t, pool.customerWrites)
			if failure == "claim" {
				require.Zero(t, pool.attemptedWrites, "do not apply before claiming the receipt")
			}
			require.Equal(t, http.StatusOK, post(), "failed delivery can be retried")
			require.True(t, pool.receipt)
			require.Equal(t, 1, pool.customerWrites)
		})
	}
}

func TestWebhookTransaction_ConcurrentDuplicateOnlyWritesOnce(t *testing.T) {
	pool := newWebhookTestPool()
	pool.lockAttempts = make(chan struct{}, 2)
	pool.writeStarted = make(chan struct{}, 2)
	release := make(chan struct{})
	pool.releaseWrite = release
	unblock := sync.OnceFunc(func() { close(release) })
	defer unblock()
	post := transactionTestDelivery(t, pool, slog.New(slog.NewTextHandler(io.Discard, nil)), linkedCheckout)
	results := make(chan int, 2)
	wait := func(ch <-chan struct{}, label string) {
		select {
		case <-ch:
		case <-time.After(5 * time.Second):
			t.Fatalf("timed out waiting for %s", label)
		}
	}
	go func() { results <- post() }()
	wait(pool.lockAttempts, "first claim")
	wait(pool.writeStarted, "first billing write")
	go func() { results <- post() }()
	wait(pool.lockAttempts, "second delivery during the first billing write")
	unblock()
	for range 2 {
		select {
		case status := <-results:
			require.Equal(t, http.StatusOK, status)
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for webhook response")
		}
	}
	require.True(t, pool.receipt)
	require.Equal(t, 1, pool.customerWrites)
	require.Equal(t, 1, pool.attemptedWrites)
}

func TestWebhookTransaction_WarnsForUnlinkedCheckoutOnlyAfterCommit(t *testing.T) {
	var logs bytes.Buffer
	pool := newWebhookTestPool()
	pool.failAt = "commit"
	post := transactionTestDelivery(t, pool, slog.New(slog.NewJSONHandler(&logs, nil)), `{"id":"cs_123","customer":null}`)

	require.Equal(t, http.StatusInternalServerError, post())
	require.False(t, pool.receipt)
	require.NotContains(t, logs.String(), "checkout_user_missing")
	logs.Reset()
	require.Equal(t, http.StatusOK, post())
	require.Equal(t, http.StatusOK, post())
	require.True(t, pool.receipt)
	require.Zero(t, pool.attemptedWrites)
	var entry map[string]any
	require.NoError(t, json.Unmarshal(logs.Bytes(), &entry), "exactly one warning across both deliveries")
	require.Equal(t, "WARN", entry["level"])
	require.Equal(t, "evt_tx", entry["event_id"])
	require.Equal(t, "checkout_user_missing", entry["reason"])
}

// A single-event pgx stand-in. It models transaction-local writes, savepoints,
// and advisory lock lifetime; the PG integration test covers actual SQL semantics.
type webhookTestPool struct {
	lock                       chan struct{}
	failAt                     string
	receipt                    bool
	customerWrites             int
	attemptedWrites            int
	lockAttempts, writeStarted chan struct{}
	releaseWrite               <-chan struct{}
}

func newWebhookTestPool() *webhookTestPool {
	return &webhookTestPool{lock: make(chan struct{}, 1)}
}

func (p *webhookTestPool) BeginTx(_ context.Context, opts pgx.TxOptions) (pgx.Tx, error) {
	if opts.IsoLevel != pgx.ReadCommitted {
		return nil, fmt.Errorf("receipt lookup requires read committed, got %q", opts.IsoLevel)
	}
	return &webhookTestTx{pool: p}, nil
}

func (p *webhookTestPool) fail(point string) error {
	if p.failAt == point {
		p.failAt = ""
		return errors.New("injected database failure")
	}
	return nil
}

type webhookTestTx struct {
	pgx.Tx
	pool          *webhookTestPool
	parent        *webhookTestTx
	locked        bool
	stagedReceipt bool
	stagedWrites  int
}

func (tx *webhookTestTx) Begin(context.Context) (pgx.Tx, error) {
	return &webhookTestTx{pool: tx.pool, parent: tx}, nil
}

func (tx *webhookTestTx) Exec(ctx context.Context, sql string, _ ...any) (pgconn.CommandTag, error) {
	switch {
	case strings.Contains(sql, "pg_advisory_xact_lock"):
		if tx.pool.lockAttempts != nil {
			tx.pool.lockAttempts <- struct{}{}
		}
		select {
		case tx.pool.lock <- struct{}{}:
			tx.locked = true
			return pgconn.CommandTag{}, nil
		case <-ctx.Done():
			return pgconn.CommandTag{}, ctx.Err()
		}
	case strings.Contains(sql, "record_stripe_webhook_event"):
		tx.stagedReceipt = true
		return pgconn.CommandTag{}, tx.pool.fail("claim")
	case strings.Contains(sql, "set_config"):
		return pgconn.CommandTag{}, nil
	default:
		return pgconn.CommandTag{}, fmt.Errorf("unexpected statement: %s", sql)
	}
}

type webhookTestRow func(...any) error

func (r webhookTestRow) Scan(dest ...any) error { return r(dest...) }

func (tx *webhookTestTx) QueryRow(_ context.Context, sql string, _ ...any) pgx.Row {
	return webhookTestRow(func(dest ...any) error {
		switch {
		case strings.Contains(sql, "has_processed_stripe_webhook_event"):
			if !tx.locked {
				return errors.New("receipt read before obtaining transaction lock")
			}
			*dest[0].(*bool) = tx.pool.receipt
			return nil
		case strings.Contains(sql, "FROM users"):
			return nil
		case strings.Contains(sql, "INSERT INTO stripe_customers"):
			if tx.parent == nil || !tx.parent.stagedReceipt {
				return errors.New("billing write outside the receipt transaction")
			}
			tx.pool.attemptedWrites++
			tx.stagedWrites++
			if tx.pool.writeStarted != nil {
				tx.pool.writeStarted <- struct{}{}
				<-tx.pool.releaseWrite
			}
			return tx.pool.fail("billing")
		default:
			return fmt.Errorf("unexpected query: %s", sql)
		}
	})
}

func (tx *webhookTestTx) Commit(context.Context) error {
	if tx.parent != nil {
		tx.parent.stagedWrites += tx.stagedWrites
		return nil
	}
	if err := tx.pool.fail("commit"); err != nil {
		return err
	}
	tx.pool.receipt = tx.stagedReceipt
	tx.pool.customerWrites += tx.stagedWrites
	tx.unlock()
	return nil
}

func (tx *webhookTestTx) Rollback(context.Context) error {
	tx.unlock()
	return nil
}

func (tx *webhookTestTx) unlock() {
	if tx.locked {
		tx.locked = false
		<-tx.pool.lock
	}
}
