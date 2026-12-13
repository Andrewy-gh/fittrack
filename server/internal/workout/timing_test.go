package workout

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

func TestTimingContract(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := NewHandler(logger, validator.New(), NewService(logger, nil))
	for _, s := range []string{
		`{"setType":"working","reps":0}`,
		`{"setType":"timed","reps":0}`,
		`{"setType":"timed","reps":3,"timing":{"kind":"cardio","seconds":35,"restTargetSeconds":90}}`,
		`{"setType":"timed","reps":0,"timing":{"kind":"carry","seconds":35,"restTargetSeconds":90}}`,
		`{"setType":"working","reps":3,"timing":{"kind":"lift","seconds":0,"restTargetSeconds":90}}`,
		`{"setType":"working","reps":3,"timing":{"kind":"lift","seconds":32,"restTargetSeconds":90,"restSeconds":-1}}`,
	} {
		body := `{"date":"2026-10-01T12:00:00Z","exercises":[{"name":"Bench Press","sets":[` + s + `]}]}`
		req := httptest.NewRequest("POST", "/api/workouts", strings.NewReader(body)).WithContext(user.WithContext(context.Background(), "test-user-a"))
		out := httptest.NewRecorder()
		handler.CreateWorkout(out, req)
		require.Equal(t, 400, out.Code, s)
	}
}

func TestWorkoutTimingRoundTrip(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	for _, mode := range []pgx.QueryExecMode{pgx.QueryExecModeCacheStatement, pgx.QueryExecModeSimpleProtocol} {
		t.Run(mode.String(), func(t *testing.T) {
			testWorkoutTimingRoundTrip(t, mode)
		})
	}
}

func testWorkoutTimingRoundTrip(t *testing.T, mode pgx.QueryExecMode) {
	fixtures, cleanup := setupTestDatabase(t)
	defer cleanup()
	cfg := fixtures.Config()
	cfg.ConnConfig.DefaultQueryExecMode = mode
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	require.NoError(t, err)
	defer pool.Close()
	ctx := user.WithContext(context.Background(), "test-user-a")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	q := db.New(pool)
	repo := exercise.NewRepository(logger, q, pool)
	svc := NewService(logger, NewRepository(logger, q, pool, repo))
	var req CreateWorkoutRequest
	require.NoError(t, json.Unmarshal([]byte(`{"date":"2026-10-01T12:00:00Z","durationSeconds":830,"exercises":[
 {"name":"Bench Press","sets":[{"setType":"warmup","reps":6},{"setType":"working","reps":9,"weight":135,"timing":{"kind":"lift","seconds":38,"restSeconds":78,"restTargetSeconds":90}}]},
 {"name":"Carry","sets":[{"setType":"timed","reps":0,"timing":{"kind":"carry","poundsPerHand":50,"distanceMeters":40,"seconds":45,"restTargetSeconds":60}}]},
 {"name":"Treadmill","sets":[{"setType":"timed","reps":0,"timing":{"kind":"cardio","speedMph":6,"gradePercent":1,"seconds":300,"restTargetSeconds":45}}]}]}`), &req))
	require.NoError(t, validator.New().Struct(req))
	id, err := svc.CreateWorkoutWithID(ctx, req)
	require.NoError(t, err)
	for i := 0; i < 2; i++ {
		detail, err := svc.GetWorkoutWithSets(ctx, id)
		require.NoError(t, err)
		require.Equal(t, req.DurationSeconds, detail.DurationSeconds)
		require.Len(t, detail.Sets, 4)
		require.Nil(t, detail.Sets[0].Timing)
		require.Equal(t, req.Exercises[0].Sets[1].Timing, detail.Sets[1].Timing)
		require.Equal(t, req.Exercises[1].Sets[0].Timing, detail.Sets[2].Timing)
		require.Equal(t, req.Exercises[2].Sets[0].Timing, detail.Sets[3].Timing)
		require.Zero(t, detail.Sets[2].Volume)
		recent, err := repo.GetRecentSetsForExercise(ctx, detail.Sets[3].ExerciseID, "test-user-a")
		require.NoError(t, err)
		require.NotEmpty(t, recent)
		require.Equal(t, detail.Sets[3].Timing, recent[0].Timing)
		if i == 0 {
			req.Exercises[0].Sets[1].Timing.Seconds = 37
			require.NoError(t, svc.UpdateWorkout(ctx, id, UpdateWorkoutRequest{Date: req.Date, Exercises: req.Exercises}))
		}
	}
}
