package workout

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"
)

// Each case holds one exercise row so both writes are in flight before either
// can finish, which makes the interleaving the same on every run.
func TestConcurrentTrainingWrites(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	const userID = "test-user-a"
	lift := func(name string, weight float64) ExerciseInput {
		return ExerciseInput{Name: name, Sets: []SetInput{{Weight: &weight, Reps: 1, SetType: "working"}}}
	}

	for _, tc := range []struct {
		name          string
		first, second func(context.Context, *WorkoutService, *exercise.ExerciseService, int32, int32) error
		manualBench   float64 // expected Bench best when it was typed in, not computed
	}{
		{
			name: "saves listing the same exercises in opposite orders",
			first: func(ctx context.Context, w *WorkoutService, _ *exercise.ExerciseService, _, _ int32) error {
				return w.CreateWorkout(ctx, CreateWorkoutRequest{Date: "2026-02-11T10:00:00Z", Exercises: []ExerciseInput{lift("Squat", 100), lift("Bench", 100), lift("Row", 100)}})
			},
			second: func(ctx context.Context, w *WorkoutService, _ *exercise.ExerciseService, _, _ int32) error {
				return w.CreateWorkout(ctx, CreateWorkoutRequest{Date: "2026-02-12T10:00:00Z", Exercises: []ExerciseInput{lift("Row", 100), lift("Bench", 100), lift("Squat", 100)}})
			},
		},
		{
			name: "recompute during a save that sets a new best",
			first: func(ctx context.Context, w *WorkoutService, _ *exercise.ExerciseService, _, _ int32) error {
				return w.CreateWorkout(ctx, CreateWorkoutRequest{Date: "2026-02-11T10:00:00Z", Exercises: []ExerciseInput{lift("Bench", 200)}})
			},
			second: func(ctx context.Context, _ *WorkoutService, e *exercise.ExerciseService, _, benchID int32) error {
				return e.UpdateExerciseHistorical1RM(ctx, benchID, exercise.UpdateExerciseHistorical1RMRequest{Mode: "recompute"})
			},
		},
		{
			name: "recompute while the best workout is deleted",
			first: func(ctx context.Context, w *WorkoutService, _ *exercise.ExerciseService, workoutID, _ int32) error {
				return w.DeleteWorkout(ctx, workoutID)
			},
			second: func(ctx context.Context, _ *WorkoutService, e *exercise.ExerciseService, _, benchID int32) error {
				return e.UpdateExerciseHistorical1RM(ctx, benchID, exercise.UpdateExerciseHistorical1RMRequest{Mode: "recompute"})
			},
		},
		{
			name:        "best typed in while its source workout is deleted",
			manualBench: 300,
			first: func(ctx context.Context, _ *WorkoutService, e *exercise.ExerciseService, _, benchID int32) error {
				manual := 300.0
				return e.UpdateExerciseHistorical1RM(ctx, benchID, exercise.UpdateExerciseHistorical1RMRequest{Mode: "manual", Historical1RM: &manual})
			},
			second: func(ctx context.Context, w *WorkoutService, _ *exercise.ExerciseService, workoutID, _ int32) error {
				return w.DeleteWorkout(ctx, workoutID)
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pool, cleanup := setupTestDatabase(t)
			defer cleanup()
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			queries := db.New(pool)
			exerciseRepo := exercise.NewRepository(logger, queries)
			workouts := NewService(logger, NewRepository(logger, queries, pool, exerciseRepo))
			exercises := exercise.NewService(exerciseRepo)
			ctx, cancel := context.WithTimeout(user.WithContext(context.Background(), userID), 20*time.Second)
			defer cancel()

			require.NoError(t, workouts.CreateWorkout(ctx, CreateWorkoutRequest{
				Date: "2026-02-10T10:00:00Z", Exercises: []ExerciseInput{lift("Bench", 150), lift("Squat", 50), lift("Row", 50)},
			}))
			var workoutID, benchID int32
			require.NoError(t, pool.QueryRow(ctx, `SELECT id, historical_1rm_source_workout_id FROM exercise WHERE user_id = $1 AND name = 'Bench'`, userID).Scan(&benchID, &workoutID))

			gate, err := pool.Begin(ctx)
			require.NoError(t, err)
			defer gate.Rollback(context.Background())
			_, err = gate.Exec(ctx, `SELECT 1 FROM exercise WHERE id = $1 FOR UPDATE`, benchID)
			require.NoError(t, err)

			first, second := make(chan error, 1), make(chan error, 1)
			go func() { first <- tc.first(ctx, workouts, exercises, workoutID, benchID) }()
			waitForBlockedWrites(t, pool, 1)
			go func() { second <- tc.second(ctx, workouts, exercises, workoutID, benchID) }()
			waitForBlockedWrites(t, pool, 2)
			require.NoError(t, gate.Rollback(ctx))
			require.NoError(t, <-first)
			require.NoError(t, <-second)

			rows, err := pool.Query(ctx, `
				SELECT e.name, e.historical_1rm IS NOT DISTINCT FROM CASE
					WHEN e.id = $2 AND $3::numeric > 0 THEN $3::numeric
					ELSE (SELECT round(max(s.weight * (1 + s.reps / 30.0)), 2) FROM "set" s WHERE s.exercise_id = e.id) END
				FROM exercise e WHERE e.user_id = $1`, userID, benchID, tc.manualBench)
			require.NoError(t, err)
			defer rows.Close()
			for rows.Next() {
				var name string
				var matches bool
				require.NoError(t, rows.Scan(&name, &matches))
				require.True(t, matches, "%s: wrong stored best", name)
			}
			require.NoError(t, rows.Err())
		})
	}
}

func waitForBlockedWrites(t *testing.T, pool *pgxpool.Pool, want int) {
	t.Helper()
	require.Eventually(t, func() bool {
		var blocked int
		err := pool.QueryRow(context.Background(), `
			SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&blocked)
		return err == nil && blocked >= want
	}, 5*time.Second, 10*time.Millisecond, "writes did not block")
}
