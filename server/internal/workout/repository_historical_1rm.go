package workout

import (
	"context"
	"fmt"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/jackc/pgx/v5/pgtype"
)

func updateHistorical1rmFromWorkout(ctx context.Context, qtx *db.Queries, workoutID int32, userID string) error {
	rows, err := qtx.GetWorkoutBestE1rmByExercise(ctx, db.GetWorkoutBestE1rmByExerciseParams{
		WorkoutID: workoutID,
		UserID:    userID,
	})
	if err != nil {
		return fmt.Errorf("get workout best e1rm by exercise failed: %w", err)
	}

	for _, row := range rows {
		if err := qtx.UpdateExerciseHistorical1RMFromWorkoutIfBetter(ctx, db.UpdateExerciseHistorical1RMFromWorkoutIfBetterParams{
			ID:            row.ExerciseID,
			Historical1rm: row.BestE1rm,
			Historical1rmSourceWorkoutID: pgtype.Int4{
				Int32: workoutID,
				Valid: true,
			},
			UserID: userID,
		}); err != nil {
			return fmt.Errorf("update exercise historical 1rm from workout if better failed (exercise_id: %d): %w", row.ExerciseID, err)
		}
	}

	return nil
}

func (wr *workoutRepository) recomputeHistorical1rmForExercisesSourcedFromWorkout(ctx context.Context, qtx *db.Queries, workoutID int32, userID string) error {
	exerciseIDs, err := qtx.ListExercisesWithHistorical1RMSourceWorkout(ctx, db.ListExercisesWithHistorical1RMSourceWorkoutParams{
		UserID: userID,
		Historical1rmSourceWorkoutID: pgtype.Int4{
			Int32: workoutID,
			Valid: true,
		},
	})
	if err != nil {
		return fmt.Errorf("list exercises with historical 1rm sourced from workout failed: %w", err)
	}

	for _, exerciseID := range exerciseIDs {
		if err := exercise.RecomputeHistorical1RM(ctx, qtx, exerciseID, pgtype.Int4{}, userID); err != nil {
			return err
		}
	}

	return nil
}
