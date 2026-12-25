package exercise

import (
	"context"
	"errors"
	"fmt"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

func floatPtrFromNumeric(n pgtype.Numeric) (*float64, error) {
	if !n.Valid {
		return nil, nil
	}
	f64, err := n.Float64Value()
	if err != nil {
		return nil, fmt.Errorf("failed to convert numeric to float64: %w", err)
	}
	return &f64.Float64, nil
}

// MARK: UpdateExerciseHistorical1RM
func (es *ExerciseService) UpdateExerciseHistorical1RM(ctx context.Context, id int32, req UpdateExerciseHistorical1RMRequest) error {
	userID, ok := user.Current(ctx)
	if !ok {
		return &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	err := es.repo.GetExercise(ctx, id, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &apperrors.NotFound{Resource: "exercise", ID: fmt.Sprintf("%d", id)}
	}
	if err != nil {
		return fmt.Errorf("failed to look up exercise before updating historical 1rm: %w", err)
	}

	mode := req.Mode
	if mode == "" {
		mode = "manual"
	}

	switch mode {
	case "recompute":
		return es.repo.RecomputeExerciseHistorical1RM(ctx, id, userID)
	case "manual":
		return es.repo.UpdateExerciseHistorical1RMManual(ctx, id, req.Historical1RM, userID)
	default:
		return fmt.Errorf("invalid mode: %q", mode)
	}
}

// RecomputeHistorical1RM stores an exercise's best remaining estimate, or clears
// it. The caller's transaction must hold LockTrainingWrites, so no set can
// change between the read and the write.
func RecomputeHistorical1RM(ctx context.Context, qtx *db.Queries, exerciseID int32, excludedWorkoutID pgtype.Int4, userID string) error {
	best, err := qtx.GetExerciseBestE1rmWithWorkout(ctx, db.GetExerciseBestE1rmWithWorkoutParams{
		UserID:            userID,
		ExerciseID:        exerciseID,
		ExcludedWorkoutID: excludedWorkoutID,
	})
	switch {
	case err == nil && best.E1rmOutOfRange:
		return &apperrors.Historical1RMConflict{}
	case err == nil:
		return qtx.SetExerciseHistorical1RM(ctx, db.SetExerciseHistorical1RMParams{
			ID:            exerciseID,
			Historical1rm: best.E1rm,
			Historical1rmSourceWorkoutID: pgtype.Int4{
				Int32: best.WorkoutID,
				Valid: true,
			},
			UserID: userID,
		})
	case errors.Is(err, pgx.ErrNoRows):
		return qtx.SetExerciseHistorical1RM(ctx, db.SetExerciseHistorical1RMParams{
			ID:                           exerciseID,
			Historical1rm:                pgtype.Numeric{Valid: false},
			Historical1rmSourceWorkoutID: pgtype.Int4{Valid: false},
			UserID:                       userID,
		})
	default:
		if excludedWorkoutID.Valid {
			return fmt.Errorf("get exercise best e1rm excluding workout failed (exercise_id: %d): %w", exerciseID, err)
		}
		return fmt.Errorf("get exercise best e1rm with workout failed (exercise_id: %d): %w", exerciseID, err)
	}
}
