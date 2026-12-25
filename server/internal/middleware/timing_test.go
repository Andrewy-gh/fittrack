package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/jackc/pgx/v5"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

func TestSanitizeQueryLabel(t *testing.T) {
	cases := []struct {
		name string
		sql  string
		want string
	}{
		{
			name: "sqlc named query",
			sql:  "-- name: GetWorkoutWithSets :many\nSELECT * FROM workout WHERE user_id = 'secret'",
			want: "GetWorkoutWithSets",
		},
		{
			name: "RLS set_config",
			sql:  "SELECT set_config('app.current_user_id', $1, false)",
			want: "rls_set_config",
		},
		{
			name: "ad hoc select omits literals",
			sql:  "SELECT email FROM users WHERE id = 'private-user-id'",
			want: "select",
		},
		{
			name: "leading comment before verb",
			sql:  "-- internal probe\nINSERT INTO workouts VALUES ('secret')",
			want: "insert",
		},
		{
			name: "unknown verb",
			sql:  "EXPLAIN ANALYZE SELECT 1",
			want: "other",
		},
		{
			name: "empty",
			sql:  "   ",
			want: "empty",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := sanitizeQueryLabel(tc.sql); got != tc.want {
				t.Fatalf("sanitizeQueryLabel() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestServerTiming_EmitsHeaderWithDBStatsAndPreservesFlusher(t *testing.T) {
	tracer := NewDBQueryTracer(nil, 0)

	var capturedCtx context.Context
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedCtx = r.Context()
		if _, ok := w.(http.Flusher); !ok {
			t.Fatal("expected ServerTiming writer to preserve http.Flusher")
		}
		qCtx := tracer.TraceQueryStart(r.Context(), nil, pgx.TraceQueryStartData{
			SQL: "-- name: ListWorkouts :many\nSELECT id FROM workout",
		})
		time.Sleep(2 * time.Millisecond)
		tracer.TraceQueryEnd(qCtx, nil, pgx.TraceQueryEndData{})

		qCtx2 := tracer.TraceQueryStart(r.Context(), nil, pgx.TraceQueryStartData{
			SQL: "SELECT set_config('app.current_user_id', $1, false)",
		})
		tracer.TraceQueryEnd(qCtx2, nil, pgx.TraceQueryEndData{})

		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
		w.(http.Flusher).Flush()
	})

	handler := ServerTiming()(next)
	req := httptest.NewRequest(http.MethodGet, "/api/workouts", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	header := rr.Header().Get("Server-Timing")
	if !strings.Contains(header, "app;dur=") {
		t.Fatalf("expected app timing in Server-Timing header, got %q", header)
	}
	if !strings.Contains(header, `db;dur=`) || !strings.Contains(header, `desc="2 queries"`) {
		t.Fatalf("expected db timing with 2 queries in Server-Timing header, got %q", header)
	}
	if !rr.Flushed {
		t.Fatal("expected underlying ResponseRecorder to be flushed")
	}

	queries, dur := RequestDBStats(capturedCtx)
	if queries != 2 || dur <= 0 {
		t.Fatalf("expected RequestDBStats=(2, >0), got (%d, %v)", queries, dur)
	}
}

func TestServerTiming_OmitsDBWhenNoQueriesRan(t *testing.T) {
	handler := ServerTiming()(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("ok"))
	}))

	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	header := rr.Result().Header.Get("Server-Timing")
	if !strings.HasPrefix(header, "app;dur=") {
		t.Fatalf("expected app timing header, got %q", header)
	}
	if strings.Contains(header, "db;") {
		t.Fatalf("did not expect db segment when no queries ran, got %q", header)
	}
}

func TestServerTiming_WritesHeaderBeforeFlushFirstResponse(t *testing.T) {
	handler := ServerTiming()(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.(http.Flusher).Flush()
	}))

	req := httptest.NewRequest(http.MethodGet, "/stream", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	if !rr.Flushed {
		t.Fatal("expected ResponseRecorder to be flushed")
	}
	header := rr.Result().Header.Get("Server-Timing")
	if !strings.HasPrefix(header, "app;dur=") {
		t.Fatalf("expected Server-Timing header on flush-first response, got %q", header)
	}
}

func TestRateLimitByPeerQuiet_ThrottlesWithoutErrorLogs(t *testing.T) {
	var exceeded int
	handler := RateLimitByPeerQuiet(1, false, func() { exceeded++ })(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusAccepted)
	}))

	for i, wantStatus := range []int{http.StatusAccepted, http.StatusTooManyRequests} {
		req := httptest.NewRequest(http.MethodPost, "/telemetry/web-vitals", nil)
		req.RemoteAddr = "127.0.0.1:12345"
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, req)
		if rr.Code != wantStatus {
			t.Fatalf("request %d status = %d, want %d", i, rr.Code, wantStatus)
		}
	}
	if exceeded != 1 {
		t.Fatalf("expected onExceeded callback once, got %d", exceeded)
	}
}

func TestDBQueryTracer_LogsSlowQueriesWithoutLeakingSQLAndRecordsMetrics(t *testing.T) {
	dbQueryDurationSeconds.Reset()

	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, nil))
	tracer := NewDBQueryTracer(logger, time.Millisecond)

	ctx := request.WithRequestID(context.Background(), "req-slow-123")
	qCtx := tracer.TraceQueryStart(ctx, nil, pgx.TraceQueryStartData{
		SQL: "-- name: GetExerciseMetricsHistory :many\nSELECT * FROM sets WHERE user_id = 'private-user-secret'",
	})
	time.Sleep(3 * time.Millisecond)
	tracer.TraceQueryEnd(qCtx, nil, pgx.TraceQueryEndData{Err: errors.New("private pg error detail")})

	if got := testutil.CollectAndCount(dbQueryDurationSeconds); got == 0 {
		t.Fatal("expected db_query_duration_seconds histogram to record sample")
	}

	out := buf.String()
	if strings.Contains(out, "private-user-secret") || strings.Contains(out, "private pg error detail") {
		t.Fatalf("slow query log leaked sensitive detail: %s", out)
	}

	var entry map[string]any
	if err := json.Unmarshal(buf.Bytes(), &entry); err != nil {
		t.Fatalf("failed to decode slow query JSON log: %v", err)
	}
	if entry["msg"] != "slow database query" {
		t.Fatalf("unexpected log msg: %v", entry["msg"])
	}
	if entry["query"] != "GetExerciseMetricsHistory" {
		t.Fatalf("unexpected query label: %v", entry["query"])
	}
	if entry["request_id"] != "req-slow-123" {
		t.Fatalf("unexpected request_id: %v", entry["request_id"])
	}
	if entry["error_present"] != true {
		t.Fatalf("expected error_present=true, got %v", entry["error_present"])
	}
}
