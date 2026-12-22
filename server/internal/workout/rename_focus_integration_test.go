package workout

import (
	"context"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/require"
)

func TestRenameFocusHistory(t *testing.T) {
	if testing.Short() {
		t.Skip("requires PostgreSQL")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.Default()
	repo := NewRepository(logger, db.New(pool), pool, nil)
	h := NewHandler(logger, validator.New(), NewService(logger, repo))
	const owner = "test-user-a"
	ctx := user.WithContext(context.Background(), owner)
	saved := map[int32]string{}
	add := func(account, focus string) int32 {
		id := setupTestWorkout(t, pool, account, "keep notes")
		_, err := pool.Exec(ctx, `UPDATE workout SET workout_focus=$1 WHERE id=$2`, focus, id)
		require.NoError(t, err)
		saved[id] = focus
		return id
	}
	a, b := add(owner, "Legs"), add(owner, "Legs")
	add(owner, "legs")
	add(owner, " Lower ")
	add("test-user-b", "Legs")
	checkHistory := func() {
		for id, expected := range saved {
			var focus, notes string
			require.NoError(t, pool.QueryRow(ctx, `SELECT workout_focus, notes FROM workout WHERE id=$1`, id).Scan(&focus, &notes))
			require.Equal(t, expected, focus)
			require.Equal(t, "keep notes", notes)
		}
	}
	change := func(ctx context.Context, source, dest string, count, status int) {
		t.Helper()
		body := fmt.Sprintf(`{"source":%q,"destination":%q,"expectedCount":%d}`, source, dest, count)
		r := httptest.NewRequestWithContext(ctx, "POST", "/api/workouts/focus-values/rename", strings.NewReader(body))
		w := httptest.NewRecorder()
		h.RenameWorkoutFocus(w, r)
		require.Equal(t, status, w.Code, w.Body.String())
	}
	change(context.Background(), "Legs", "Lower", 2, 401)
	change(ctx, "Legs", "  ", 2, 400)
	change(ctx, "Legs", "Legs", 2, 400)
	change(ctx, "Legs", strings.Repeat("x", 257), 2, 400)
	change(ctx, "Legs", "Lower", 0, 400)
	change(ctx, "Legs", "Lower", 1, 409)
	checkHistory()
	change(ctx, "Legs", "Squat", 2, 204)
	saved[a], saved[b] = "Squat", "Squat"
	checkHistory()
	change(ctx, "Squat", " Lower ", 2, 204)
	saved[a], saved[b] = " Lower ", " Lower "
	checkHistory()
	values, err := repo.ListWorkoutFocusValues(ctx, owner)
	require.NoError(t, err)
	require.ElementsMatch(t, []string{" Lower ", "legs"}, values)

	// A preview of one match is already stale. While the rename is waiting
	// on a normal edit, another save joins the source (2 → 3 → 2 matches).
	// The rename must not combine the old snapshot with just the departure.
	add(owner, "Push")
	leaving := add(owner, "Push")
	// Repeat with a valid initial count: after an edit removes one match
	// the other update must roll back, even if a different workout joined.
	for _, expected := range []int{1, 2} {
		edit, err := pool.Begin(ctx)
		require.NoError(t, err)
		defer edit.Rollback(ctx)
		_, err = edit.Exec(ctx, "UPDATE workout SET workout_focus='Pull' WHERE id=$1", leaving)
		require.NoError(t, err)
		done := make(chan int, 1)
		go func() {
			r := httptest.NewRequestWithContext(ctx, "POST", "/api/workouts/focus-values/rename",
				strings.NewReader(fmt.Sprintf(`{"source":"Push","destination":"Upper","expectedCount":%d}`, expected)))
			w := httptest.NewRecorder()
			h.RenameWorkoutFocus(w, r)
			done <- w.Code
		}()
		// A stale request may also reject immediately without waiting on the edit.
		require.Eventually(t, func() bool {
			if len(done) != 0 {
				return true
			}
			var blocked bool
			err := pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
			AND $1::int = ANY(pg_blocking_pids(pid)))`, int32(edit.Conn().PgConn().PID())).Scan(&blocked)
			return err == nil && blocked
		}, 5*time.Second, 10*time.Millisecond)
		joining := add(owner, "Push")
		require.NoError(t, edit.Commit(ctx))
		saved[leaving] = "Pull"
		require.Equal(t, 409, <-done)
		checkHistory()
		leaving = joining
	}

	// Opposing previews can both be valid before either change commits, but
	// after one merge the other must be stale, not swap the two labels.
	results := make(chan int, 2)
	start := make(chan struct{})
	for _, body := range []string{
		`{"source":"legs","destination":" Lower ","expectedCount":1}`,
		`{"source":" Lower ","destination":"legs","expectedCount":3}`,
	} {
		go func() {
			r := httptest.NewRequestWithContext(ctx, "POST", "/api/workouts/focus-values/rename", strings.NewReader(body))
			w := httptest.NewRecorder()
			<-start
			h.RenameWorkoutFocus(w, r)
			results <- w.Code
		}()
	}
	close(start)
	require.ElementsMatch(t, []int{204, 409}, []int{<-results, <-results})
	values, err = repo.ListWorkoutFocusValues(ctx, owner)
	require.NoError(t, err)
	require.Len(t, values, 3)
}
