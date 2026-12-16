package middleware

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/jackc/pgx/v5"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

var dbQueryDurationSeconds = promauto.NewHistogramVec(
	prometheus.HistogramOpts{
		Name:    "db_query_duration_seconds",
		Help:    "Duration of PostgreSQL queries executed through pgx in seconds",
		Buckets: []float64{0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5},
	},
	[]string{"query", "status"},
)

type requestTimingKey struct{}

type requestTiming struct {
	startedAt  time.Time
	mu         sync.Mutex
	dbQueries  int
	dbDuration time.Duration
}

func (rt *requestTiming) recordDB(d time.Duration) {
	rt.mu.Lock()
	rt.dbQueries++
	rt.dbDuration += d
	rt.mu.Unlock()
}

func (rt *requestTiming) snapshot() (total time.Duration, dbQueries int, dbDuration time.Duration) {
	rt.mu.Lock()
	dbQueries = rt.dbQueries
	dbDuration = rt.dbDuration
	rt.mu.Unlock()
	return time.Since(rt.startedAt), dbQueries, dbDuration
}

func timingFromContext(ctx context.Context) *requestTiming {
	if ctx == nil {
		return nil
	}
	rt, _ := ctx.Value(requestTimingKey{}).(*requestTiming)
	return rt
}

// RequestDBStats returns the accumulated database query count and total duration
// observed for the current HTTP request context.
func RequestDBStats(ctx context.Context) (queries int, duration time.Duration) {
	rt := timingFromContext(ctx)
	if rt == nil {
		return 0, 0
	}
	_, queries, duration = rt.snapshot()
	return queries, duration
}

type serverTimingResponseWriter struct {
	http.ResponseWriter
	timing  *requestTiming
	written bool
}

func (w *serverTimingResponseWriter) writeTimingHeader() {
	if w.written {
		return
	}
	w.written = true
	total, dbQueries, dbDuration := w.timing.snapshot()
	header := formatServerTiming(total, dbQueries, dbDuration)
	if existing := w.Header().Get("Server-Timing"); existing != "" {
		w.Header().Set("Server-Timing", existing+", "+header)
	} else {
		w.Header().Set("Server-Timing", header)
	}
}

func (w *serverTimingResponseWriter) WriteHeader(code int) {
	w.writeTimingHeader()
	w.ResponseWriter.WriteHeader(code)
}

func (w *serverTimingResponseWriter) Write(b []byte) (int, error) {
	w.writeTimingHeader()
	return w.ResponseWriter.Write(b)
}

func (w *serverTimingResponseWriter) Flush() {
	w.writeTimingHeader()
	if flusher, ok := w.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func (w *serverTimingResponseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func formatServerTiming(total time.Duration, dbQueries int, dbDuration time.Duration) string {
	appMS := float64(total.Microseconds()) / 1000.0
	if dbQueries <= 0 {
		return fmt.Sprintf("app;dur=%.1f", appMS)
	}
	dbMS := float64(dbDuration.Microseconds()) / 1000.0
	unit := "queries"
	if dbQueries == 1 {
		unit = "query"
	}
	return fmt.Sprintf(`app;dur=%.1f, db;dur=%.1f;desc="%d %s"`, appMS, dbMS, dbQueries, unit)
}

// ServerTiming attaches per-request timing state to the context and emits a
// W3C Server-Timing response header summarizing total handler and database time.
func ServerTiming() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			rt := &requestTiming{startedAt: time.Now()}
			ctx := context.WithValue(r.Context(), requestTimingKey{}, rt)

			tw := &serverTimingResponseWriter{
				ResponseWriter: w,
				timing:         rt,
			}
			next.ServeHTTP(tw, r.WithContext(ctx))
			// Cover handlers that return cleanly with an implicit 200 and empty body.
			tw.writeTimingHeader()
		})
	}
}

type queryTraceKey struct{}

type queryTraceState struct {
	startedAt time.Time
	label     string
}

type dbQueryTracer struct {
	logger        *slog.Logger
	slowThreshold time.Duration
}

// NewDBQueryTracer returns a pgx.QueryTracer that records per-request database
// timing, observes low-cardinality Prometheus query duration histograms, and
// emits sanitized warnings when queries exceed slowThreshold.
func NewDBQueryTracer(logger *slog.Logger, slowThreshold time.Duration) pgx.QueryTracer {
	return &dbQueryTracer{
		logger:        logger,
		slowThreshold: slowThreshold,
	}
}

func (t *dbQueryTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	return context.WithValue(ctx, queryTraceKey{}, queryTraceState{
		startedAt: time.Now(),
		label:     sanitizeQueryLabel(data.SQL),
	})
}

func (t *dbQueryTracer) TraceQueryEnd(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData) {
	state, ok := ctx.Value(queryTraceKey{}).(queryTraceState)
	if !ok {
		return
	}
	duration := time.Since(state.startedAt)

	if rt := timingFromContext(ctx); rt != nil {
		rt.recordDB(duration)
	}

	status := "ok"
	if data.Err != nil {
		status = "error"
	}
	dbQueryDurationSeconds.WithLabelValues(state.label, status).Observe(duration.Seconds())

	if t.logger != nil && t.slowThreshold > 0 && duration >= t.slowThreshold {
		t.logger.Warn("slow database query",
			"query", state.label,
			"duration_ms", duration.Milliseconds(),
			"request_id", request.GetRequestID(ctx),
			"error_present", data.Err != nil,
		)
	}
}

// sanitizeQueryLabel derives a bounded, PII-free query name from SQL text.
// sqlc queries begin with "-- name: QueryName :one|:many|:exec"; ad hoc
// statements fall back to known infrastructure tags or the leading SQL verb.
func sanitizeQueryLabel(sql string) string {
	trimmed := strings.TrimSpace(sql)
	if trimmed == "" {
		return "empty"
	}

	if strings.HasPrefix(trimmed, "-- name:") {
		rest := strings.TrimSpace(strings.TrimPrefix(trimmed, "-- name:"))
		if end := strings.IndexAny(rest, " \t\r\n:"); end > 0 {
			name := rest[:end]
			if isSafeMetricIdentifier(name) {
				return name
			}
		}
	}

	if strings.Contains(trimmed, "set_config('app.current_user_id'") {
		return "rls_set_config"
	}

	// Strip any leading SQL comments before inspecting the statement verb.
	for strings.HasPrefix(trimmed, "--") {
		nl := strings.IndexByte(trimmed, '\n')
		if nl < 0 {
			return "other"
		}
		trimmed = strings.TrimSpace(trimmed[nl+1:])
	}

	fields := strings.Fields(trimmed)
	if len(fields) == 0 {
		return "other"
	}
	switch strings.ToUpper(fields[0]) {
	case "SELECT", "INSERT", "UPDATE", "DELETE", "WITH", "BEGIN", "COMMIT", "ROLLBACK":
		return strings.ToLower(fields[0])
	default:
		return "other"
	}
}

func isSafeMetricIdentifier(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_') {
			return false
		}
	}
	return true
}
