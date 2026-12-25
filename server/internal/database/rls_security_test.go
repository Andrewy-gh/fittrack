package db

import (
	"context"
	"fmt"
	"log"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRLSPolicyBypassPrevention(t *testing.T) {
	pool, cleanup := setupSecurityTestDatabase(t)
	defer cleanup()

	// Check if running as superuser first
	var isSuperuser bool
	err := pool.QueryRow(context.Background(), "SELECT usesuper FROM pg_user WHERE usename = current_user").Scan(&isSuperuser)
	require.NoError(t, err)

	if isSuperuser {
		t.Skip("Skipping bypass prevention tests - running as superuser (RLS policies are bypassed)")
	}

	userA := "bypass-test-user-a"
	userB := "bypass-test-user-b"

	setupSecurityTestUser(t, pool, userA)
	setupSecurityTestUser(t, pool, userB)

	workoutA := setupSecurityTestWorkout(t, pool, userA, "User A's private workout")
	workoutB := setupSecurityTestWorkout(t, pool, userB, "User B's private workout")

	t.Run("Direct_Query_Bypass_Prevention", func(t *testing.T) {
		ctx := context.Background()
		conn, err := pool.Acquire(ctx)
		require.NoError(t, err)
		defer conn.Release()
		_, err = conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", userB)
		require.NoError(t, err)

		// Try various methods to bypass RLS and access User A's data
		bypassAttempts := []struct {
			name  string
			query string
			args  []interface{}
		}{
			{
				name:  "Direct ID Access",
				query: "SELECT id FROM workout WHERE id = $1",
				args:  []interface{}{workoutA},
			},
			{
				name:  "OR Injection Attempt",
				query: "SELECT id FROM workout WHERE user_id = $1 OR 1=1",
				args:  []interface{}{userB},
			},
			{
				name:  "UNION Injection Attempt",
				query: "SELECT id FROM workout WHERE user_id = $1 UNION SELECT id FROM workout WHERE id = $2",
				args:  []interface{}{userB, workoutA},
			},
			{
				name:  "Function Bypass Attempt",
				query: "SELECT id FROM workout WHERE current_user_id() = $1 OR id = $2",
				args:  []interface{}{userB, workoutA},
			},
		}

		for _, attempt := range bypassAttempts {
			t.Run(attempt.name, func(t *testing.T) {
				rows, err := conn.Query(ctx, attempt.query, attempt.args...)
				require.NoError(t, err, "Query should not error, but should return filtered results")
				defer rows.Close()

				var foundWorkoutIDs []int32
				for rows.Next() {
					var id int32
					err = rows.Scan(&id)
					require.NoError(t, err)
					foundWorkoutIDs = append(foundWorkoutIDs, id)
				}

				// Should only find User B's workout, never User A's
				for _, id := range foundWorkoutIDs {
					assert.NotEqual(t, workoutA, id,
						"Should never return User A's workout ID via bypass attempt: %s", attempt.name)
					if id == workoutB {
						// This is fine - user can see their own workout
						continue
					}
				}
			})
		}
	})

	t.Run("Runtime_Role_Cannot_Bypass_RLS", func(t *testing.T) {
		ctx := context.Background()
		var superuser, bypassRLS, ownsUnforcedRLSTable bool
		err := pool.QueryRow(ctx, `
			SELECT
				r.rolsuper,
				r.rolbypassrls,
				EXISTS (
					SELECT 1
					FROM pg_class c
					JOIN pg_namespace n ON n.oid = c.relnamespace
					WHERE c.relowner = r.oid
					  AND n.nspname = 'public'
					  AND c.relrowsecurity
					  AND NOT c.relforcerowsecurity
					  AND c.relname IN ('users', 'workout')
				)
			FROM pg_roles r
			WHERE r.rolname = current_user
		`).Scan(&superuser, &bypassRLS, &ownsUnforcedRLSTable)
		require.NoError(t, err)
		assert.False(t, superuser, "runtime role must not be a superuser")
		assert.False(t, bypassRLS, "runtime role must not have BYPASSRLS")
		assert.False(t, ownsUnforcedRLSTable, "runtime role must not own an RLS table unless FORCE RLS is enabled")
	})

	t.Run("Missing_Context_Denies_Access", func(t *testing.T) {
		ctx := context.Background()
		conn, err := pool.Acquire(ctx)
		require.NoError(t, err)
		defer conn.Release()
		_, err = conn.Exec(ctx, "SELECT set_config('app.current_user_id', '', false)")
		require.NoError(t, err)

		var count int
		err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM workout").Scan(&count)
		require.NoError(t, err)
		assert.Equal(t, 0, count, "empty user context should see no workouts")
	})
}

func TestRLSSessionVariableEdgeCases(t *testing.T) {
	pool, cleanup := setupSecurityTestDatabase(t)
	defer cleanup()

	// Check if running as superuser first
	var isSuperuser bool
	err := pool.QueryRow(context.Background(), "SELECT usesuper FROM pg_user WHERE usename = current_user").Scan(&isSuperuser)
	require.NoError(t, err)

	if isSuperuser {
		t.Skip("Skipping edge case tests - running as superuser (RLS policies are bypassed)")
	}

	userID := "edge-case-user"
	setupSecurityTestUser(t, pool, userID)
	workoutID := setupSecurityTestWorkout(t, pool, userID, "Edge case workout")

	ctx := context.Background()
	conn, err := pool.Acquire(ctx)
	require.NoError(t, err)
	defer conn.Release()

	t.Run("Empty_Session_Variable", func(t *testing.T) {
		_, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', '', false)")
		require.NoError(t, err)

		var count int
		err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM workout WHERE id = $1", workoutID).Scan(&count)
		require.NoError(t, err)
		assert.Equal(t, 0, count, "Should return 0 results when session variable is empty")
	})

	t.Run("Null_Session_Variable", func(t *testing.T) {
		_, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', NULL, false)")
		require.NoError(t, err)

		var count int
		err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM workout WHERE id = $1", workoutID).Scan(&count)
		require.NoError(t, err)
		assert.Equal(t, 0, count, "Should return 0 results when session variable is null")
	})

	t.Run("Invalid_User_ID_Format", func(t *testing.T) {
		invalidUserIDs := []string{
			"nonexistent-user",
			"user'; DROP TABLE workout; --",
			"<script>alert('xss')</script>",
			"../../etc/passwd",
			// Note: Very long string test removed due to potential null byte issues
		}

		for _, invalidID := range invalidUserIDs {
			t.Run(fmt.Sprintf("InvalidID_%s", invalidID[:min(10, len(invalidID))]), func(t *testing.T) {
				// Set invalid session variable
				_, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", invalidID)
				require.NoError(t, err, "Setting invalid user ID should not error")

				var count int
				err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM workout WHERE id = $1", workoutID).Scan(&count)
				require.NoError(t, err, "Query with invalid user ID should not error")

				assert.Equal(t, 0, count, "Should return 0 results for invalid user ID: %s", invalidID)
			})
		}
	})

	t.Run("Switching_User_Context_On_One_Connection", func(t *testing.T) {
		_, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", userID)
		require.NoError(t, err)

		var count int
		err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM workout WHERE id = $1", workoutID).Scan(&count)
		require.NoError(t, err)
		assert.Equal(t, 1, count)

		_, err = conn.Exec(ctx, "SELECT set_config('app.current_user_id', '', false)")
		require.NoError(t, err)
		err = conn.QueryRow(ctx, "SELECT COUNT(*) FROM workout WHERE id = $1", workoutID).Scan(&count)
		require.NoError(t, err)
		assert.Equal(t, 0, count)
	})

	t.Run("Current_User_ID_Function_Behavior", func(t *testing.T) {
		for _, expected := range []string{userID, ""} {
			_, err := conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", expected)
			require.NoError(t, err)

			var actual string
			err = conn.QueryRow(ctx, "SELECT current_user_id()").Scan(&actual)
			require.NoError(t, err)
			assert.Equal(t, expected, actual)
		}
	})
}

// === HELPER FUNCTIONS ===

func getTestDatabaseURL() string {
	if err := godotenv.Load("../../.env"); err != nil {
		log.Printf("Warning: .env file not found: %v", err)
	}

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://postgres:password@localhost:5432/fittrack_test?sslmode=disable"
	}
	return dbURL
}

func setupSecurityTestDatabase(t *testing.T) (*pgxpool.Pool, func()) {
	t.Helper()

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, getTestDatabaseURL())
	require.NoError(t, err, "Failed to create database pool")

	err = pool.Ping(ctx)
	require.NoError(t, err, "Failed to ping database")

	setupSecurityRLS(t, pool)

	return pool, func() {
		cleanupSecurityTestData(t, pool)
		pool.Close()
	}
}

// The migrated RLS settings and policies are what these tests check, so never
// recreate them here. FORCE only makes a table owner obey them, like the
// non-owner production runtime role.
func setupSecurityRLS(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	_, err := pool.Exec(context.Background(), "ALTER TABLE users FORCE ROW LEVEL SECURITY; ALTER TABLE workout FORCE ROW LEVEL SECURITY")
	require.NoError(t, err)
}

func setupSecurityTestUser(t *testing.T, pool *pgxpool.Pool, userID string) {
	t.Helper()
	ctx := context.Background()
	conn, err := pool.Acquire(ctx)
	require.NoError(t, err)
	defer conn.Release()

	_, err = conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", userID)
	require.NoError(t, err)
	_, err = conn.Exec(ctx, "INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", userID)
	require.NoError(t, err)
}

func setupSecurityTestWorkout(t *testing.T, pool *pgxpool.Pool, userID, notes string) int32 {
	t.Helper()
	ctx := context.Background()
	conn, err := pool.Acquire(ctx)
	require.NoError(t, err)
	defer conn.Release()

	_, err = conn.Exec(ctx, "SELECT set_config('app.current_user_id', $1, false)", userID)
	require.NoError(t, err)

	var workoutID int32
	err = conn.QueryRow(ctx,
		"INSERT INTO workout (date, notes, user_id) VALUES (NOW(), $1, $2) RETURNING id",
		notes, userID).Scan(&workoutID)
	require.NoError(t, err)

	return workoutID
}

func cleanupSecurityTestData(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()

	// Delete as each user, so cleanup never turns RLS off.
	for _, userID := range []string{"bypass-test-user-a", "bypass-test-user-b", "edge-case-user"} {
		for _, table := range []string{"workout", "users"} {
			_, err := pool.Exec(ctx, fmt.Sprintf(
				"DO $$ BEGIN PERFORM set_config('app.current_user_id', '%[1]s', true); DELETE FROM %[2]s WHERE user_id = '%[1]s'; END $$",
				userID, table))
			assert.NoError(t, err, "clean up %s for %s", table, userID)
		}
	}

	// Restore the migrated owner behavior.
	_, err := pool.Exec(ctx, "ALTER TABLE users NO FORCE ROW LEVEL SECURITY; ALTER TABLE workout NO FORCE ROW LEVEL SECURITY")
	assert.NoError(t, err)
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
