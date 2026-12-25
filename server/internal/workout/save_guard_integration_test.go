package workout

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/require"
)

func TestWorkoutSaveGuards(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	q := db.New(pool)
	h := NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, q, pool, exercise.NewRepository(logger, q))))
	const owner, other = "test-user-a", "test-user-b"
	const key = "5b0f4a53-55ab-4c0c-9f4e-6a3f1f1f0c11"

	workouts := func(t *testing.T, userID string) (ids []int32) {
		t.Helper()
		rows, err := pool.Query(user.WithContext(context.Background(), userID), `SELECT id FROM workout WHERE user_id=$1 ORDER BY id`, userID)
		require.NoError(t, err)
		defer rows.Close()
		for rows.Next() {
			var id int32
			require.NoError(t, rows.Scan(&id))
			ids = append(ids, id)
		}
		require.NoError(t, rows.Err())
		return ids
	}
	body := func(extra string, reps ...int) string {
		sets := make([]string, len(reps))
		for i, n := range reps {
			sets[i] = fmt.Sprintf(`{"reps":%d,"setType":"working"}`, n)
		}
		return fmt.Sprintf(`{"date":"2026-12-14T12:00:00Z","exercises":[{"name":"Squat","sets":[%s]}]%s}`, strings.Join(sets, ","), extra)
	}
	create := func(userID, saveKey, body string) *httptest.ResponseRecorder {
		out := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/workouts", strings.NewReader(body)).WithContext(user.WithContext(context.Background(), userID))
		if saveKey != "" {
			req.Header.Set("Idempotency-Key", saveKey)
		}
		h.CreateWorkout(out, req)
		return out
	}

	t.Run("retries of one draft log one workout", func(t *testing.T) {
		before := len(workouts(t, owner))
		results := make(chan *httptest.ResponseRecorder, 4)
		for range cap(results) {
			go func() { results <- create(owner, key, body("", 5, 5)) }()
		}
		for range cap(results) {
			out := <-results
			require.Equal(t, http.StatusOK, out.Code, out.Body.String())
		}
		require.Len(t, workouts(t, owner), before+1)

		changed := create(owner, key, body("", 5, 5, 5))
		require.Equal(t, http.StatusConflict, changed.Code, changed.Body.String())
		require.Len(t, workouts(t, owner), before+1)
	})

	t.Run("a failed save does not use up its key", func(t *testing.T) {
		const fresh = "0d8f0d2e-7d44-4a51-8f0a-8d6bb9f0a001"
		before := len(workouts(t, owner))
		// Recommendation validation runs after writing the workout and its sets.
		bad := create(owner, fresh, body(`,"recommendations":[{"exerciseName":"Different","recommendation":{"exerciseId":1,"readiness":"normal","explanation":"test","policyVersion":"exercise-plan-v2"}}]`, 5))
		require.Equal(t, http.StatusBadRequest, bad.Code, bad.Body.String())
		require.Equal(t, http.StatusOK, create(owner, fresh, body("", 5)).Code)
		require.Len(t, workouts(t, owner), before+1)
	})

	t.Run("keys are private to their owner", func(t *testing.T) {
		before := len(workouts(t, other))
		out := create(other, key, body("", 5, 5))
		require.Equal(t, http.StatusOK, out.Code, out.Body.String())
		require.Len(t, workouts(t, other), before+1)
	})

	t.Run("requests without a key stay independent", func(t *testing.T) {
		before := len(workouts(t, owner))
		for range 2 {
			require.Equal(t, http.StatusOK, create(owner, "", body("", 5)).Code)
		}
		require.Len(t, workouts(t, owner), before+2)
		require.Equal(t, http.StatusBadRequest, create(owner, "not-a-uuid", body("", 5)).Code)
	})

	t.Run("a stale edit cannot replace a newer one", func(t *testing.T) {
		require.Equal(t, http.StatusOK, create(owner, "", body("", 5)).Code)
		ids := workouts(t, owner)
		id := fmt.Sprint(ids[len(ids)-1])
		load := func() (detail WorkoutDetailResponse) {
			out := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/workouts/"+id, nil).WithContext(user.WithContext(context.Background(), owner))
			req.SetPathValue("id", id)
			h.GetWorkoutWithSets(out, req)
			require.Equal(t, http.StatusOK, out.Code, out.Body.String())
			require.NoError(t, json.Unmarshal(out.Body.Bytes(), &detail))
			return detail
		}
		edit := func(version int32, reps ...int) *httptest.ResponseRecorder {
			extra := ""
			if version != 0 {
				extra = fmt.Sprintf(`,"expectedVersion":%d`, version)
			}
			out := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPut, "/api/workouts/"+id, strings.NewReader(body(extra, reps...))).WithContext(user.WithContext(context.Background(), owner))
			req.SetPathValue("id", id)
			h.UpdateWorkout(out, req)
			return out
		}

		loaded := load().Version
		require.EqualValues(t, 1, loaded)
		require.Equal(t, http.StatusNoContent, edit(loaded, 5, 5, 5).Code)
		require.EqualValues(t, 2, load().Version)

		// Repeating an edit whose reply was lost is not a conflict.
		require.Equal(t, http.StatusNoContent, edit(loaded, 5, 5, 5).Code)
		require.EqualValues(t, 2, load().Version)

		stale := edit(loaded, 8)
		require.Equal(t, http.StatusConflict, stale.Code, stale.Body.String())
		require.Len(t, load().Sets, 3)

		// Older clients send no version and keep replacing unconditionally.
		require.Equal(t, http.StatusNoContent, edit(0, 6, 6).Code)
		require.Len(t, load().Sets, 2)
		require.Equal(t, http.StatusConflict, edit(loaded, 5, 5, 5).Code)
		require.Equal(t, http.StatusBadRequest, edit(-1, 5).Code)
	})
}
