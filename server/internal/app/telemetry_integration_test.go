package app

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/account"
	"github.com/Andrewy-gh/fittrack/server/internal/aichat"
	"github.com/Andrewy-gh/fittrack/server/internal/auth"
	"github.com/Andrewy-gh/fittrack/server/internal/config"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/featureaccess"
	"github.com/Andrewy-gh/fittrack/server/internal/health"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"
)

type telemetryQueryTracer struct{}
type telemetryQueryCountKey struct{}

func (telemetryQueryTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	if count, ok := ctx.Value(telemetryQueryCountKey{}).(*int); ok {
		(*count)++
	}
	return ctx
}

func (telemetryQueryTracer) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

type telemetryReadFunc func([]byte) (int, error)

func (f telemetryReadFunc) Read(p []byte) (int, error) { return f(p) }

type telemetryTokens map[string]string

func (tokens telemetryTokens) GetUserIDFromToken(token string) (string, error) {
	if id, ok := tokens[token]; ok {
		return id, nil
	}
	return "", fmt.Errorf("unrecognized test token")
}

func TestTelemetryBatchPostgres(t *testing.T) {
	if testing.Short() || os.Getenv("DATABASE_URL") == "" {
		t.Skip("requires a migrated test database")
	}
	ctx := context.Background()
	poolCfg, err := pgxpool.ParseConfig(os.Getenv("DATABASE_URL"))
	require.NoError(t, err)
	poolCfg.ConnConfig.Tracer = telemetryQueryTracer{}
	poolCfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	poolCfg.MaxConns = 1 // Force sequential requests to reuse the RLS session.
	poolCfg.PrepareConn = func(ctx context.Context, conn *pgx.Conn) (bool, error) {
		id, _ := user.Current(ctx)
		_, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", id)
		return true, err
	}
	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)

	owner := pool
	if adminURL := os.Getenv("ADMIN_DATABASE_URL"); adminURL != "" {
		owner, err = pgxpool.New(ctx, adminURL)
		require.NoError(t, err)
		t.Cleanup(owner.Close)
	}
	alice, bob := uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		_, err := owner.Exec(ctx, sql, args...)
		require.NoError(t, err)
	}
	exec(`INSERT INTO users (user_id) VALUES ($1), ($2)`, alice, bob)
	t.Cleanup(func() { exec(`DELETE FROM users WHERE user_id IN ($1, $2)`, alice, bob) })
	grant := func(id string) {
		exec(`INSERT INTO user_feature_access (user_id, feature_key, source) VALUES ($1, 'ai_chatbot', 'manual')`, id)
	}
	grant(alice)

	logger := slog.New(slog.DiscardHandler)
	queries := db.New(pool)
	access := featureaccess.NewService(logger, featureaccess.NewRepository(logger, queries))
	chat := aichat.NewHandler(logger, aichat.NewService(logger, access, nil, nil, nil))
	accounts := account.NewHandler(logger, account.NewService(logger, account.NewRepository(logger, queries), nil))
	cfg := &config.Config{RateLimitRPM: 1000}
	api := &api{logger: logger, cfg: cfg, queries: queries}
	router := api.routes(&workout.WorkoutHandler{}, &exercise.ExerciseHandler{}, &featureaccess.Handler{}, health.NewHandler(logger, nil), chat, nil, nil, accounts, nil)
	users := user.NewService(logger, user.NewRepository(logger, queries, pool))
	handler := newAPIHandler(cfg, logger, router, auth.NewAuthenticator(logger, telemetryTokens{"alice": alice, "bob": bob}, users))

	send := func(method, path, token string, body io.Reader, status int) int {
		t.Helper()
		var count int
		req := httptest.NewRequestWithContext(context.WithValue(ctx, telemetryQueryCountKey{}, &count), method, path, body)
		req.Header.Set("x-stack-access-token", token)
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		require.Equal(t, status, res.Code, res.Body.String())
		return count
	}
	const single = "/api/ai/chat/telemetry"
	const batch = single + "/batch"
	const stream = `{"category":"stream","outcome":"server_error","stage":"pre_start"}`
	const ux = `{"category":"ux","outcome":"failure_toast_shown"}`
	const pair = `[` + stream + `,` + ux + `]`
	counts := func(cohort string) (values [2]float64) {
		t.Helper()
		families, err := prometheus.DefaultGatherer.Gather()
		require.NoError(t, err)
		for _, family := range families {
			if family.GetName() != "ai_chat_client_outcomes_total" {
				continue
			}
			for _, metric := range family.Metric {
				labels := make(map[string]string)
				for _, label := range metric.Label {
					labels[label.GetName()] = label.GetValue()
				}
				if labels["cohort"] != cohort {
					continue
				}
				switch {
				case labels["category"] == "stream" && labels["outcome"] == "server_error" && labels["stage"] == "pre_start":
					values[0] = metric.GetCounter().GetValue()
				case labels["category"] == "ux" && labels["outcome"] == "failure_toast_shown" && labels["stage"] == "n/a":
					values[1] = metric.GetCounter().GetValue()
				}
			}
		}
		return values
	}
	checkPair := func(cohort string, body io.Reader, token string) int {
		t.Helper()
		other := "beta"
		if cohort == other {
			other = "non_beta"
		}
		a, b := counts(cohort), counts(other)
		queries := send(http.MethodPost, batch, token, body, http.StatusAccepted)
		require.Equal(t, [2]float64{a[0] + 1, a[1] + 1}, counts(cohort))
		require.Equal(t, b, counts(other))
		return queries
	}

	before := send(http.MethodPost, single, "alice", strings.NewReader(stream), http.StatusAccepted) +
		send(http.MethodPost, single, "alice", strings.NewReader(ux), http.StatusAccepted)
	after := checkPair("beta", strings.NewReader(pair), "alice")
	t.Logf("two events: %d SQL commands as singles, %d as a pair (including RLS setup)", before, after)
	require.Equal(t, 8, before)
	require.Equal(t, 4, after)

	checkPair("non_beta", strings.NewReader(pair), "bob")
	// Revocation while the payload is read must be reflected by the subsequent lookup.
	body := strings.NewReader(pair)
	checkPair("non_beta", telemetryReadFunc(func(p []byte) (int, error) {
		if body.Len() == len(pair) {
			require.Zero(t, pool.Stat().AcquiredConns(), "waiting for telemetry must not pin a connection")
			exec(`UPDATE user_feature_access SET revoked_at = now() WHERE user_id = $1`, alice)
		}
		return body.Read(p)
	}), "alice")

	grant(alice)
	checkPair("beta", strings.NewReader(pair), "alice")
	send(http.MethodDelete, "/api/account", "alice", nil, http.StatusNoContent)
	// A still-valid provider token can reprovision a local row, as before. It must
	// never restore the deleted grant, nor inherit Bob's fresh grant.
	grant(bob)
	checkPair("beta", strings.NewReader(pair), "bob")
	checkPair("non_beta", strings.NewReader(pair), "alice")

	a, b := counts("beta"), counts("non_beta")
	for _, invalid := range []string{`[` + stream + `,{"category":"ux","outcome":"unknown"}]`, `[` + stream + `]`, pair + ` {}`, pair + strings.Repeat(" ", 1024)} {
		// Only user provisioning lookup + RLS setup; no cohort SQL or partial metric write.
		require.Equal(t, 2, send(http.MethodPost, batch, "bob", strings.NewReader(invalid), http.StatusBadRequest))
	}
	require.Zero(t, send(http.MethodPost, batch, "invalid", strings.NewReader(pair), http.StatusUnauthorized))
	require.Equal(t, a, counts("beta"))
	require.Equal(t, b, counts("non_beta"))
}
