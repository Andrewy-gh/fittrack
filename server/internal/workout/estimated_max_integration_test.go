package workout

import (
	"context"
	"io"
	"log/slog"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/testutils"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/stretchr/testify/require"
)

func TestEstimatedMaxQueriesMatchSharedCases(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	service := NewService(logger, NewRepository(logger, queries, pool, exercise.NewRepository(logger, queries)))
	const userID = "test-user-a"
	ctx := user.WithContext(testutils.SetTestUserContext(context.Background(), t, pool, userID), userID)

	for _, tc := range testutils.EstimatedMaxCases(t) {
		t.Run(tc.Name, func(t *testing.T) {
			var sets []SetInput
			for _, set := range tc.Sets {
				sets = append(sets, SetInput{Weight: set.Weight, Reps: set.Reps, SetType: set.SetType})
			}
			workoutID, err := service.CreateWorkoutWithID(ctx, CreateWorkoutRequest{
				Date:      "2026-02-10T10:00:00Z",
				Exercises: []ExerciseInput{{Name: tc.Name, Sets: sets}},
			})
			require.NoError(t, err)
			var exerciseID int32
			require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM exercise WHERE user_id=$1 AND name=$2`, userID, tc.Name).Scan(&exerciseID))
			best := func(query string, got pgtype.Numeric) {
				t.Helper()
				value, err := got.Float64Value()
				require.NoError(t, err)
				require.InDelta(t, tc.Best, value.Float64, 0.001, query)
			}

			detail, err := queries.GetExerciseDetail(ctx, db.GetExerciseDetailParams{ID: exerciseID, UserID: userID})
			require.NoError(t, err)
			best("exercise detail", detail.BestE1rm)
			best("record stored when the workout was saved", detail.Historical1rm)

			byExercise, err := queries.GetWorkoutBestE1rmByExercise(ctx, db.GetWorkoutBestE1rmByExerciseParams{WorkoutID: workoutID, UserID: userID})
			require.NoError(t, err)
			require.Len(t, byExercise, 1)
			best("workout best", byExercise[0].BestE1rm)

			recomputed, err := queries.GetExerciseBestE1rmWithWorkout(ctx, db.GetExerciseBestE1rmWithWorkoutParams{UserID: userID, ExerciseID: exerciseID})
			require.NoError(t, err)
			best("recomputed record", recomputed.E1rm)

			history, err := queries.GetExerciseMetricsHistoryRawAll(ctx, db.GetExerciseMetricsHistoryRawAllParams{ExerciseID: exerciseID, UserID: userID})
			require.NoError(t, err)
			require.Len(t, history, 1)
			require.InDelta(t, tc.Best, history[0].SessionBestE1rm, 0.005, "metrics history best")
			require.InDelta(t, tc.Average, history[0].SessionAvgE1rm, 0.005, "metrics history average")
		})
	}
}
