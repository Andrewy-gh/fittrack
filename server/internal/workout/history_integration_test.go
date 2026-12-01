package workout

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/require"
)

func TestHistoryAfterLastExerciseDeletion(t *testing.T) {
	if testing.Short() {
		t.Skip("requires database")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	exerciseRepo := exercise.NewRepository(logger, queries, pool)
	handler := NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, queries, pool, exerciseRepo)))
	exerciseHandler := exercise.NewHandler(logger, validator.New(), exercise.NewService(logger, exerciseRepo))
	owner, other := "test-user-a", "test-user-b"
	first := setupTestWorkout(t, pool, owner, "first")
	second := setupTestWorkout(t, pool, owner, "second")
	older := setupTestWorkout(t, pool, owner, "backdated")
	setID := setupTestSet(t, pool, owner, first)
	ctx := user.WithContext(setTestUserContext(context.Background(), t, pool, owner), owner)
	var exerciseID int32
	require.NoError(t, pool.QueryRow(ctx, `SELECT exercise_id FROM "set" WHERE id=$1`, setID).Scan(&exerciseID))
	_, err := pool.Exec(ctx, `UPDATE workout SET date = CASE WHEN id = $1 THEN '2024-01-01T00:00:00Z'::timestamptz ELSE '2025-01-01T00:00:00Z'::timestamptz END WHERE id = ANY($2)`, older, []int32{first, second, older})
	require.NoError(t, err)
	del := httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/exercises/%d", exerciseID), nil).WithContext(ctx)
	del.SetPathValue("id", fmt.Sprint(exerciseID))
	dw := httptest.NewRecorder()
	exerciseHandler.DeleteExercise(dw, del)
	require.Equal(t, http.StatusNoContent, dw.Code, dw.Body.String())
	list := httptest.NewRecorder()
	handler.ListWorkouts(list, httptest.NewRequest(http.MethodGet, "/api/workouts", nil).WithContext(ctx))
	require.Equal(t, http.StatusOK, list.Code)
	var workouts []db.Workout
	require.NoError(t, json.Unmarshal(list.Body.Bytes(), &workouts))
	require.Len(t, workouts, 3)
	require.Equal(t, []int32{second, first, older}, []int32{workouts[0].ID, workouts[1].ID, workouts[2].ID})
	for _, tc := range []struct {
		name, user string
		id         int32
		status     int
	}{
		{"empty owned", owner, first, http.StatusOK},
		{"foreign", other, first, http.StatusNotFound},
		{"missing", owner, older + 100000, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requestCtx := user.WithContext(setTestUserContext(context.Background(), t, pool, tc.user), tc.user)
			req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workouts/%d", tc.id), nil).WithContext(requestCtx)
			req.SetPathValue("id", fmt.Sprint(tc.id))
			w := httptest.NewRecorder()
			handler.GetWorkoutWithSets(w, req)
			require.Equal(t, tc.status, w.Code, w.Body.String())
			if tc.status == http.StatusOK {
				var detail WorkoutDetailResponse
				require.NoError(t, json.Unmarshal(w.Body.Bytes(), &detail))
				require.Empty(t, detail.Sets)
				require.NotNil(t, detail.Summary)
				require.Equal(t, tc.id, detail.Summary.ID)
				require.True(t, workouts[1].Date.Time.Equal(detail.Summary.Date))
			}
		})
	}
}
