package app

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

func TestPoolMetricsScrape(t *testing.T) {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Skip("requires a test database")
	}
	cfg, err := pgxpool.ParseConfig(url)
	require.NoError(t, err)
	cfg.MaxConns = 1
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	require.NoError(t, err)
	defer pool.Close()
	handler := (&api{pool: pool}).metricsHandler()

	checkScrape := func(handler http.Handler, active, idle, max, canceled int, wait float64) {
		t.Helper()
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, httptest.NewRequest("GET", "/metrics", nil))
		require.Equal(t, http.StatusOK, rr.Code)
		body := rr.Body.String()
		for _, line := range []string{
			"# TYPE promhttp_metric_handler_requests_total counter",
			"# TYPE go_goroutines gauge",
			"# TYPE db_connections_max gauge",
			"# TYPE db_acquires_canceled_total counter",
			"# TYPE db_empty_acquire_wait_seconds_total counter",
			fmt.Sprintf("db_connections_active %d", active),
			fmt.Sprintf("db_connections_idle %d", idle),
			fmt.Sprintf("db_connections_max %d", max),
			fmt.Sprintf("db_acquires_canceled_total %d", canceled),
			fmt.Sprintf("db_empty_acquire_wait_seconds_total %g", wait),
		} {
			if !strings.Contains(body, "\n"+line+"\n") {
				t.Fatalf("missing metric line %q", line)
			}
		}
	}

	// Warm the pool so the next acquire adds to total acquire duration only.
	require.NoError(t, pool.Ping(t.Context()))
	held, err := pool.Acquire(t.Context())
	require.NoError(t, err)
	defer held.Release()
	cold := pool.Stat().EmptyAcquireWaitTime()
	require.Positive(t, cold)
	checkScrape(handler, 1, 0, 1, 0, cold.Seconds())

	// Only pool contention runs on the fake clock. Both waiters must block
	// before the deadline advances, and the surviving waiter gets the slot.
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		go func() {
			conn, err := pool.Acquire(t.Context())
			if err != nil {
				t.Error(err)
				return
			}
			conn.Release()
		}()
		_, err := pool.Acquire(ctx)
		require.ErrorIs(t, err, context.DeadlineExceeded)
		held.Release()
		synctest.Wait()
	})

	wait := pool.Stat().EmptyAcquireWaitTime()
	require.Greater(t, wait, cold)
	checkScrape(handler, 0, 1, 1, 1, wait.Seconds())

	cfg = cfg.Copy()
	cfg.MaxConns = 2
	other, err := pgxpool.NewWithConfig(t.Context(), cfg)
	require.NoError(t, err)
	defer other.Close()
	checkScrape((&api{pool: other}).metricsHandler(), 0, 0, 2, 0, 0)
	checkScrape(handler, 0, 1, 1, 1, wait.Seconds())
}
