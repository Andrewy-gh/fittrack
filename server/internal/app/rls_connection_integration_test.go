package app

import (
	"context"
	"io"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/config"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestOpenDatabaseRejectsOwnerRoleWhenRLSIsRequired(t *testing.T) {
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DATABASE_URL is required for database integration test")
	}
	parsed, err := url.Parse(databaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1") {
		t.Skip("owner-role assertion is only for the repository's local test database")
	}

	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatalf("open local database: %v", err)
	}
	defer pool.Close()
	if err := pool.Ping(context.Background()); err != nil {
		t.Fatalf("ping local database: %v", err)
	}

	err = validateProductionDatabaseRole(context.Background(), pool)
	if err == nil || !strings.Contains(err.Error(), "owns_rls_table=true") {
		t.Fatalf("expected owner-role rejection, got %v", err)
	}
}

func TestOpenDatabaseSetsRLSContextForEveryAcquisition(t *testing.T) {
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DATABASE_URL is required for database integration test")
	}

	cfg := databaseTestConfig(databaseURL)
	pool, err := openDatabase(context.Background(), cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("open database: %v", err)
	}
	defer pool.Close()

	for _, userID := range []string{"rls-context-user-a", "rls-context-user-b"} {
		ctx := user.WithContext(context.Background(), userID)
		var got string
		if err := pool.QueryRow(ctx, "SELECT current_user_id()").Scan(&got); err != nil {
			t.Fatalf("read current user for %s: %v", userID, err)
		}
		if got != userID {
			t.Fatalf("current user = %q, want %q", got, userID)
		}
	}

	var cleared string
	if err := pool.QueryRow(context.Background(), "SELECT current_user_id()").Scan(&cleared); err != nil {
		t.Fatalf("read cleared current user: %v", err)
	}
	if cleared != "" {
		t.Fatalf("unauthenticated acquisition retained user %q", cleared)
	}
}

func TestOpenDatabaseDiscardsConnectionWhenRLSContextFails(t *testing.T) {
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		t.Skip("DATABASE_URL is required for database integration test")
	}

	ctx := context.Background()
	cfg := databaseTestConfig(databaseURL)
	cfg.DBMaxConns = 1
	pool, err := openDatabase(ctx, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("open database: %v", err)
	}
	defer pool.Close()

	var brokenPID uint32
	if err := pool.QueryRow(ctx, "SELECT pg_backend_pid()").Scan(&brokenPID); err != nil {
		t.Fatalf("read pooled backend pid: %v", err)
	}

	admin, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatalf("open admin connection: %v", err)
	}
	defer admin.Close(ctx)
	var terminated bool
	if err := admin.QueryRow(ctx, "SELECT pg_terminate_backend($1, 5000)", brokenPID).Scan(&terminated); err != nil || !terminated {
		t.Fatalf("terminate pooled backend %d: terminated=%v err=%v", brokenPID, terminated, err)
	}

	// The idle connection is now closed server-side, so set_config fails in
	// PrepareConn. The request fails, but the connection must be destroyed
	// instead of going back to the idle pool to fail the next request too.
	if _, err := pool.Exec(user.WithContext(ctx, "rls-context-user"), "SELECT 1"); err == nil || !strings.Contains(err.Error(), "set RLS user context") {
		t.Fatalf("expected RLS context failure on terminated connection, got %v", err)
	}
	// pgxpool destroys asynchronously, but a released connection is idle at once.
	if idle := pool.Stat().IdleConns(); idle != 0 {
		t.Fatalf("pool returned %d connection(s) to idle after RLS context failure, want 0", idle)
	}

	var freshPID uint32
	if err := pool.QueryRow(user.WithContext(ctx, "rls-context-user"), "SELECT pg_backend_pid()").Scan(&freshPID); err != nil {
		t.Fatalf("next acquisition after RLS context failure: %v", err)
	}
	if freshPID == brokenPID {
		t.Fatalf("next acquisition reused terminated backend %d", brokenPID)
	}
}

func databaseTestConfig(databaseURL string) *config.Config {
	return &config.Config{
		DatabaseURL:   databaseURL,
		Environment:   "development",
		DBMaxConns:    2,
		DBMinConns:    0,
		DBMaxConnIdle: "30s",
		DBMaxConnLife: "30m",
		DBHealthCheck: "30s",
	}
}
