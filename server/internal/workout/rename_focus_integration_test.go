package workout

import (
	"context"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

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
	require.Len(t, values, 1)
}
