package exercise

import (
	"context"
	"errors"
	"fmt"
	"github.com/Andrewy-gh/fittrack/server/internal/workoutday"
	"strings"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/exercisecatalog"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
)

type ExerciseRepository interface {
	UpdateExerciseCatalog(ctx context.Context, id int32, userID string, catalogID *string) error
	// UpdateExerciseMuscles replaces the user's own muscles. Nil removes them.
	UpdateExerciseMuscles(ctx context.Context, id int32, userID string, muscles *Muscles) error

	ListExercises(ctx context.Context, userID string) ([]db.Exercise, error)
	GetExercise(ctx context.Context, id int32, userID string) error
	GetExerciseDetail(ctx context.Context, id int32, userID string) (db.GetExerciseDetailRow, error)
	// GetOrCreateExercise uses catalogID to classify a new exercise. It never
	// changes an existing one.
	GetOrCreateExercise(ctx context.Context, name string, catalogID *string, userID string) (db.Exercise, error)
	// GetOrCreateExerciseTx does the same in the caller's transaction, which must
	// hold LockTrainingWrites.
	GetOrCreateExerciseTx(ctx context.Context, qtx *db.Queries, name string, catalogID *string, userID string) (db.Exercise, error)
	GetExerciseWithSets(ctx context.Context, id int32, userID string) ([]db.GetExerciseWithSetsRow, error)
	GetRecentSetsForExercise(ctx context.Context, id int32, userID string) ([]db.GetRecentSetsForExerciseRow, error)
	GetExerciseMetricsHistory(ctx context.Context, exerciseID int32, userID string) ([]ExerciseMetricsHistoryPoint, MetricsHistoryBucket, error)
	UpdateExerciseName(ctx context.Context, id int32, name, userID string) error
	RecomputeExerciseHistorical1RM(ctx context.Context, id int32, userID string) error
	UpdateExerciseHistorical1RMManual(ctx context.Context, id int32, historical1rm *float64, userID string) error
	DeleteExercise(ctx context.Context, id int32, userID string) error
}

type ExerciseService struct {
	repo ExerciseRepository
}

func NewService(repo ExerciseRepository) *ExerciseService {
	return &ExerciseService{
		repo: repo,
	}
}

func (es *ExerciseService) ListExercises(ctx context.Context) ([]db.Exercise, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	exercises, err := es.repo.ListExercises(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to list exercises: %w", err)
	}
	return exercises, nil
}

func (es *ExerciseService) GetExerciseWithSets(ctx context.Context, id int32) (*ExerciseDetailResponse, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	exercise, err := es.repo.GetExerciseDetail(ctx, id, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, &apperrors.NotFound{Resource: "exercise", ID: fmt.Sprintf("%d", id)}
	}
	if err != nil {
		return nil, fmt.Errorf("failed to look up exercise detail: %w", err)
	}

	sets, err := es.repo.GetExerciseWithSets(ctx, id, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get exercise with sets: %w", err)
	}

	// Convert database rows to response type
	setResponses, err := es.convertExerciseWithSetsRows(sets)
	if err != nil {
		return nil, fmt.Errorf("failed to convert exercise with sets rows: %w", err)
	}

	historical1rm, err := floatPtrFromNumeric(exercise.Historical1rm)
	if err != nil {
		return nil, err
	}
	bestE1RM, err := floatPtrFromNumeric(exercise.BestE1rm)
	if err != nil {
		return nil, err
	}

	var historical1rmUpdatedAt *time.Time
	if exercise.Historical1rmUpdatedAt.Valid {
		t := exercise.Historical1rmUpdatedAt.Time
		historical1rmUpdatedAt = &t
	}

	var historical1rmSourceWorkoutID *int32
	if exercise.Historical1rmSourceWorkoutID.Valid {
		id := exercise.Historical1rmSourceWorkoutID.Int32
		historical1rmSourceWorkoutID = &id
	}

	var muscles *Muscles
	if exercise.PrimaryMuscles != nil {
		muscles = &Muscles{Primary: exercise.PrimaryMuscles, Secondary: exercise.SecondaryMuscles}
	}

	return &ExerciseDetailResponse{
		Exercise: ExerciseDetailExerciseResponse{
			ID:                           exercise.ID,
			Name:                         exercise.Name,
			CreatedAt:                    exercise.CreatedAt.Time,
			UpdatedAt:                    exercise.UpdatedAt.Time,
			UserID:                       exercise.UserID,
			Historical1RM:                historical1rm,
			Historical1RMUpdatedAt:       historical1rmUpdatedAt,
			Historical1RMSourceWorkoutID: historical1rmSourceWorkoutID,
			BestE1RM:                     bestE1RM,
			Catalog:                      exercisecatalog.Find(exercise.CatalogID.String),
			Muscles:                      muscles,
		},
		Sets: setResponses,
	}, nil
}

func (es *ExerciseService) GetOrCreateExercise(ctx context.Context, name string, catalogID *string) (*db.Exercise, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	if catalogID != nil && exercisecatalog.Find(*catalogID) == nil {
		return nil, errInvalidCatalog
	}

	exercise, err := es.repo.GetOrCreateExercise(ctx, name, catalogID, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get or create exercise: %w", err)
	}
	return &exercise, nil
}

func (es *ExerciseService) GetRecentSetsForExercise(ctx context.Context, id int32) ([]RecentSetsResponse, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return nil, &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	sets, err := es.repo.GetRecentSetsForExercise(ctx, id, userID)
	if err != nil {
		return nil, fmt.Errorf("failed to get recent sets for exercise: %w", err)
	}
	out := make([]RecentSetsResponse, 0, len(sets))
	for _, row := range sets {
		var weight *float64
		if row.Weight.Valid {
			n, err := row.Weight.Float64Value()
			if err != nil {
				return nil, err
			}
			weight = &n.Float64
		}
		var focus *string
		if row.WorkoutFocus.Valid {
			focus = &row.WorkoutFocus.String
		}
		out = append(out, RecentSetsResponse{SetType: row.SetType, Timing: row.Timing, SetID: row.SetID, WorkoutID: row.WorkoutID, WorkoutDate: row.WorkoutDate.Time, DateIntent: workoutday.FromStorage(row.DateIntent, row.CalendarDate), WorkoutFocus: focus, Weight: weight, Reps: row.Reps, ExerciseOrder: &row.ExerciseOrder, SetOrder: &row.SetOrder, CreatedAt: row.CreatedAt.Time})
	}
	return out, nil
}

// MARK: UpdateExerciseName
func (es *ExerciseService) UpdateExerciseName(ctx context.Context, id int32, name string) error {
	userID, ok := user.Current(ctx)
	if !ok {
		return &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	err := es.repo.GetExercise(ctx, id, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &apperrors.NotFound{Resource: "exercise", ID: fmt.Sprintf("%d", id)}
	}
	if err != nil {
		return fmt.Errorf("failed to look up exercise before update: %w", err)
	}

	if err := es.repo.UpdateExerciseName(ctx, id, strings.TrimSpace(name), userID); err != nil {
		return fmt.Errorf("failed to update exercise name: %w", err)
	}

	return nil
}

// MARK: DeleteExercise
func (es *ExerciseService) DeleteExercise(ctx context.Context, id int32) error {
	userID, ok := user.Current(ctx)
	if !ok {
		return &apperrors.Unauthorized{Resource: "exercise", UserID: ""}
	}

	err := es.repo.GetExercise(ctx, id, userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return &apperrors.NotFound{Resource: "exercise", ID: fmt.Sprintf("%d", id)}
	}
	if err != nil {
		return fmt.Errorf("failed to look up exercise before delete: %w", err)
	}

	if err := es.repo.DeleteExercise(ctx, id, userID); err != nil {
		return fmt.Errorf("failed to delete exercise: %w", err)
	}

	return nil
}

// convertExerciseWithSetsRows converts database rows to response type, handling pgtype.Numeric to float64 conversion
func (es *ExerciseService) convertExerciseWithSetsRows(rows []db.GetExerciseWithSetsRow) ([]ExerciseWithSetsResponse, error) {
	response := make([]ExerciseWithSetsResponse, len(rows))

	for i, row := range rows {
		// Convert weight from pgtype.Numeric to *float64
		var weight *float64
		if row.Weight.Valid {
			f64, err := row.Weight.Float64Value()
			if err != nil {
				return nil, fmt.Errorf("failed to convert weight: %w", err)
			}
			weight = &f64.Float64
		}

		// Convert volume from pgtype.Numeric to float64
		var volume float64
		if row.Volume.Valid {
			f64, err := row.Volume.Float64Value()
			if err != nil {
				return nil, fmt.Errorf("failed to convert volume: %w", err)
			}
			volume = f64.Float64
		}

		// Convert exercise_order and set_order from int32 to *int32
		var exerciseOrder *int32
		if row.ExerciseOrder != 0 {
			exerciseOrder = &row.ExerciseOrder
		}

		var setOrder *int32
		if row.SetOrder != 0 {
			setOrder = &row.SetOrder
		}

		// Convert workout_notes from pgtype.Text to *string
		var workoutNotes *string
		if row.WorkoutNotes.Valid {
			workoutNotes = &row.WorkoutNotes.String
		}

		response[i] = ExerciseWithSetsResponse{
			WorkoutID:     row.WorkoutID,
			WorkoutDate:   row.WorkoutDate.Time,
			DateIntent:    workoutday.FromStorage(row.DateIntent, row.CalendarDate),
			WorkoutNotes:  workoutNotes,
			SetID:         row.SetID,
			Weight:        weight,
			Timing:        row.Timing,
			Reps:          row.Reps,
			SetType:       row.SetType,
			ExerciseID:    row.ExerciseID,
			ExerciseName:  row.ExerciseName,
			ExerciseOrder: exerciseOrder,
			SetOrder:      setOrder,
			Volume:        volume,
		}
	}

	return response, nil
}
