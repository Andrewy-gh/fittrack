package workouttimer

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/user"
	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

type capture struct {
	requests chan *http.Request
	release  chan struct{}
}

func (c capture) Do(r *http.Request) (*http.Response, error) {
	c.requests <- r
	if c.release != nil {
		select {
		case <-c.release:
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
	}
	return &http.Response{StatusCode: 201, Body: http.NoBody}, nil
}

func TestSubscriptionBoundary(t *testing.T) {
	private, public, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	s, err := New(nil, slog.Default(), "https://example.org", private)
	require.NoError(t, err)
	require.Equal(t, public, s.push.VAPIDPublicKey)
	_, err = New(nil, slog.Default(), "https://example.org", "invalid")
	require.Error(t, err)
	d := delivery{Kind: "carry", Subscription: webpush.Subscription{Keys: webpush.Keys{P256dh: public, Auth: "AAAAAAAAAAAAAAAAAAAAAA"}}}
	for _, host := range []string{"https://127.0.0.1/test", "https://web.push.apple.com@example.org/test", "http://web.push.apple.com/longtestpath", "https://web.push.apple.com.example.org/longtestpath", "https://fcm.googleapis.com/other"} {
		d.Subscription.Endpoint = host
		require.False(t, d.valid())
	}
	d.Subscription.Endpoint = "https://web.push.apple.com/longtestpath"
	require.True(t, d.valid())
	d.Subscription.Keys.P256dh = "invalid"
	require.False(t, d.valid())
	mux := http.NewServeMux()
	s.Register(mux)
	for _, method := range []string{"GET", "PUT"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/api/workout-timer", nil))
		require.Equal(t, 401, w.Code)
	}
}

func TestReminderLifecycle(t *testing.T) {
	url := os.Getenv("DATABASE_URL")
	if testing.Short() || url == "" {
		t.Skip("requires a migrated local test database")
	}
	cfg, err := pgxpool.ParseConfig(url)
	require.NoError(t, err)
	if cfg.ConnConfig.Host != "127.0.0.1" && cfg.ConnConfig.Host != "localhost" {
		t.Skip("local databases only")
	}
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	cfg.PrepareConn = func(ctx context.Context, c *pgx.Conn) (bool, error) {
		owner, _ := user.Current(ctx)
		_, err := c.Exec(ctx, "SELECT set_config('app.current_user_id',$1,false)", owner)
		return true, err
	}
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	require.NoError(t, err)
	defer pool.Close()
	id := uuid.NewString()
	ctx := user.WithContext(t.Context(), id)
	_, err = pool.Exec(ctx, "INSERT INTO users(user_id) VALUES ($1)", id)
	require.NoError(t, err)
	defer pool.Exec(ctx, "DELETE FROM users WHERE user_id=$1", id)
	private, public, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	service, err := New(pool, slog.Default(), "https://fit.test", private)
	require.NoError(t, err)
	mux := http.NewServeMux()
	service.Register(mux)
	cmd := Command{Action: "schedule", DeviceID: uuid.NewString(), Revision: 1, Kind: "rest", Endpoint: "https://web.push.apple.com/fixture-only", Auth: "AAAAAAAAAAAAAAAAAAAAAA", P256dh: public, DueAt: time.Now().Add(time.Minute).UnixMilli()}
	send := func(status int) {
		t.Helper()
		raw, err := json.Marshal(cmd)
		require.NoError(t, err)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "PUT", "/api/workout-timer", bytes.NewReader(raw)))
		require.Equal(t, status, w.Code)
	}
	send(204)
	send(204) // identical retry after a lost acknowledgement
	scheduled := cmd.DueAt
	cmd.DueAt++
	send(409)
	cmd.Revision = 3
	cmd.DueAt = 0
	cmd.Action = "cancel"
	raw, err := json.Marshal(cmd)
	require.NoError(t, err)
	cancelBody := string(raw[:len(raw)-1]) + `,"future":true}`
	atLimit := cancelBody + strings.Repeat(" ", 4096-len(cancelBody))
	put := func(body string) int {
		req := httptest.NewRequestWithContext(ctx, "PUT", "/api/workout-timer", strings.NewReader(body))
		req.ContentLength = -1
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		return w.Code
	}
	for name, body := range map[string]string{"trailing JSON": cancelBody + " {}", "oversized whitespace": atLimit + " "} {
		t.Run(name, func(t *testing.T) {
			status := put(body)
			var unchanged bool
			require.NoError(t, pool.QueryRow(ctx, `SELECT revision=1 AND due_at IS NOT DISTINCT FROM $2 AND delivery IS NOT NULL
				FROM workout_timer WHERE user_id=$1`, id, time.UnixMilli(scheduled)).Scan(&unchanged))
			require.Equal(t, 400, status)
			require.True(t, unchanged)
		})
	}
	require.Equal(t, 204, put(atLimit))
	cmd.Action = "schedule"
	cmd.DueAt = time.Now().Add(time.Minute).UnixMilli()
	cmd.Revision = 2
	send(409)
	var due *time.Time
	require.NoError(t, pool.QueryRow(ctx, "SELECT due_at FROM workout_timer WHERE user_id=$1", id).Scan(&due))
	require.Nil(t, due)
	cmd.Revision = 4
	cmd.DueAt = time.Now().Add(3 * time.Second).UnixMilli()
	send(204)
	cmd.Action = "hold"
	send(204)
	send(409)
	require.NoError(t, pool.QueryRow(ctx, "SELECT due_at FROM workout_timer WHERE user_id=$1", id).Scan(&due))
	require.Equal(t, cmd.DueAt+1000, due.UnixMilli())
	cmd.Action = "cancel"
	send(204)
	send(409) // the same handoff cannot be claimed twice
	cmd.Action = "schedule"
	// A second dispatcher can see a due row locked by a concurrent edit.
	cmd.Revision = 5
	cmd.DueAt = time.Now().Add(time.Minute).UnixMilli()
	send(204)
	_, err = pool.Exec(ctx, "UPDATE workout_timer SET due_at=now()-interval '1 second' WHERE user_id=$1", id)
	require.NoError(t, err)
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, "SELECT 1 FROM workout_timer WHERE user_id=$1 FOR UPDATE", id)
	require.NoError(t, err)
	delay, unavailable, err := service.next(t.Context())
	require.NoError(t, err)
	require.Nil(t, unavailable)
	require.Positive(t, delay)
	require.NoError(t, tx.Rollback(ctx))
	cmd.Revision = 6
	cmd.Kind = "carry"
	cmd.DueAt = time.Now().Add(350 * time.Millisecond).UnixMilli()
	send(204)
	// A different process can recover the deadline. Both use a fake transport
	// so this test cannot contact a device or an external push provider.
	out := capture{requests: make(chan *http.Request, 4)}
	restarted, err := New(pool, slog.Default(), "https://fit.test", private)
	require.NoError(t, err)
	restarted.push.HTTPClient = out
	service.push.HTTPClient = out
	run, stop := context.WithCancel(t.Context())
	defer stop()
	done := make(chan struct{})
	go func() { defer close(done); restarted.Run(run) }()
	select {
	case req := <-out.requests:
		require.GreaterOrEqual(t, time.Now().UnixMilli(), cmd.DueAt)
		require.Equal(t, "10", req.Header.Get("TTL"))
		require.Equal(t, "high", req.Header.Get("Urgency"))
		require.NotEmpty(t, req.Header.Get("Authorization"))
		body, err := io.ReadAll(req.Body)
		require.NoError(t, err)
		require.NotContains(t, string(body), "carry")
	case <-time.After(4 * time.Second):
		t.Fatal("pending timer was not recovered")
	}
	stop()
	<-done
	// A canceled scheduler query can close its connection mid-PrepareConn.
	pool.Reset()
	wait, extra, err := service.next(t.Context())
	require.Nil(t, extra)
	require.Less(t, wait, 10*time.Second)
	require.NoError(t, err)
	require.Empty(t, out.requests)
	var cleared bool
	require.NoError(t, pool.QueryRow(ctx, "SELECT due_at IS NULL AND delivery IS NULL FROM workout_timer WHERE user_id=$1", id).Scan(&cleared))
	require.True(t, cleared)

	// The surviving peer slept before the writer scheduled the timers. No
	// wake signal reaches it. Block every provider response until all three
	// requests have started to exercise independent delivery.
	burst := capture{requests: make(chan *http.Request, 3), release: make(chan struct{})}
	restarted.push.HTTPClient = burst
	ctx2, cancel := context.WithCancel(t.Context())
	defer cancel()
	finished := make(chan struct{})
	go func() { defer close(finished); restarted.Run(ctx2) }()
	defer func() { cancel(); <-finished }()
	cmd.DueAt = time.Now().Add(400 * time.Millisecond).UnixMilli()
	for range 3 {
		cmd.DeviceID = uuid.NewString()
		send(204)
	}
	timeout := time.After(8 * time.Second)
	for range 3 {
		select {
		case <-burst.requests:
		case <-timeout:
			t.Fatal("a slow delivery or missed wakeup blocked other reminders")
		}
	}
	cancel()
	select {
	case <-finished:
		t.Fatal("shutdown abandoned claimed sends")
	case <-time.After(75 * time.Millisecond):
	}
	close(burst.release)
}
