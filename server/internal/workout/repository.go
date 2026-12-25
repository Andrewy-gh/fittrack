package workout

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type workoutRepository struct {
	logger       *slog.Logger
	queries      *db.Queries
	conn         *pgxpool.Pool
	exerciseRepo exercise.ExerciseRepository
}

func NewRepository(logger *slog.Logger, queries *db.Queries, conn *pgxpool.Pool, exerciseRepo exercise.ExerciseRepository) WorkoutRepository {
	return &workoutRepository{
		logger:       logger,
		queries:      queries,
		conn:         conn,
		exerciseRepo: exerciseRepo,
	}
}

// MARK: ListWorkouts
func (wr *workoutRepository) ListWorkouts(ctx context.Context, userId string) ([]db.Workout, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	workoutRows, err := wr.queries.ListWorkouts(ctx, userId)
	if err != nil {
		// Check if this might be an RLS-related error
		if db.IsRowLevelSecurityError(err) {
			wr.logger.Error("list workouts query failed - RLS policy violation",
				"error", err,
				"user_id", userId,
				"error_type", "rls_violation")
		} else {
			wr.logger.Error("list workouts query failed", "error", err, "user_id", userId)
		}
		return nil, fmt.Errorf("failed to list workouts: %w", err)
	}

	if workoutRows == nil {
		return []db.Workout{}, nil
	}

	// Convert ListWorkoutsRow to Workout
	workouts := make([]db.Workout, len(workoutRows))
	for i, row := range workoutRows {
		workouts[i] = db.Workout{
			AssistantDraftID: row.AssistantDraftID,
			DurationSeconds:  row.DurationSeconds,
			ID:               row.ID,
			Date:             row.Date,
			Notes:            row.Notes,
			WorkoutFocus:     row.WorkoutFocus,
			CreatedAt:        row.CreatedAt,
			UpdatedAt:        row.UpdatedAt,
			DateIntent:       row.DateIntent,
			CalendarDate:     row.CalendarDate,
			// UserID is not returned by optimized query but was used for filtering
			UserID: userId,
		}
	}

	return workouts, nil
}

func (wr *workoutRepository) GetLatestWorkoutNote(ctx context.Context, userID string) (db.GetLatestWorkoutNoteRow, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	note, err := wr.queries.GetLatestWorkoutNote(ctx, userID)
	if err != nil {
		if db.IsRowLevelSecurityError(err) {
			wr.logger.Error("get latest workout note query failed - RLS policy violation",
				"error", err,
				"user_id", userID,
				"error_type", "rls_violation")
		}
		return db.GetLatestWorkoutNoteRow{}, fmt.Errorf("failed to get latest workout note: %w", err)
	}

	return note, nil
}

// MARK: GetWorkout
func (wr *workoutRepository) GetWorkout(ctx context.Context, id int32, userID string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	params := db.GetWorkoutParams{
		ID:     id,
		UserID: userID,
	}
	_, err := wr.queries.GetWorkout(ctx, params)
	if err != nil {
		// Check if this might be an RLS-related error
		if db.IsRowLevelSecurityError(err) {
			wr.logger.Error("get workout query failed - RLS policy violation",
				"error", err,
				"workout_id", id,
				"user_id", userID,
				"error_type", "rls_violation")
		} else {
			wr.logger.Error("get workout query failed",
				"workout_id", id,
				"user_id", userID,
				"error", err)
		}
		return fmt.Errorf("failed to get workout (id: %d): %w", id, err)
	}

	return nil
}

// MARK: GetWorkoutWithSets
func (wr *workoutRepository) GetWorkoutWithSets(ctx context.Context, id int32, userID string) ([]db.GetWorkoutWithSetsRow, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	params := db.GetWorkoutWithSetsParams{
		ID:     id,
		UserID: userID,
	}
	workoutWithSets, err := wr.queries.GetWorkoutWithSets(ctx, params)
	if err != nil {
		// Check if this might be an RLS-related error
		if db.IsRowLevelSecurityError(err) {
			wr.logger.Error("get workout with sets query failed - RLS policy violation",
				"error", err,
				"workout_id", id,
				"user_id", userID,
				"error_type", "rls_violation")
		} else {
			wr.logger.Error("get workout with sets query failed",
				"workout_id", id,
				"user_id", userID,
				"error", err)
		}
		return nil, fmt.Errorf("failed to get workout with sets (id: %d): %w", id, err)
	}

	if workoutWithSets == nil {
		workoutWithSets = []db.GetWorkoutWithSetsRow{}
	}

	// Log empty results that might indicate RLS filtering
	if len(workoutWithSets) == 0 {
		wr.logger.Debug("get workout with sets returned empty results",
			"workout_id", id,
			"user_id", userID,
			"potential_rls_filtering", true)
	}

	return workoutWithSets, nil
}

// errSaveKeyReused means the draft was already saved with different details.
var errSaveKeyReused = errors.New("This workout was already saved. Edit it in Workouts, then discard this draft.")

// errWorkoutChanged means a newer edit was saved after the editor loaded.
var errWorkoutChanged = errors.New("This workout was changed somewhere else. Your edits are still here. Clear them to load the latest version.")

var errDraftUnavailable = errors.New("This suggestion was already logged or removed. Check Workouts before discarding your edits.")

func (wr *workoutRepository) SaveWorkoutWithID(ctx context.Context, reformatted *ReformattedRequest, userID string) (int32, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Start transaction
	tx, err := wr.conn.Begin(ctx)
	if err != nil {
		wr.logger.Error("failed to begin transaction", "error", err)
		return 0, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := wr.queries.WithTx(tx)
	// The old UTC RFC3339 round trip rejected a year outside four digits
	// after offset normalization. Keep that boundary without reparsing the date.
	if year := reformatted.Workout.Date.UTC().Year(); year < 0 || year > 9999 {
		return 0, fmt.Errorf("failed to transform request: invalid date format: UTC year %d is out of range", year)
	}
	// Deleting in this transaction serializes competing saves. A failed
	// workout write restores the proposal, including its capacity slot.
	source := reformatted.AssistantDraftID
	if source != "" {
		result, err := tx.Exec(ctx, `DELETE FROM assistant_draft WHERE user_id=$1 AND id=$2::uuid`, userID, source)
		if err != nil {
			return 0, err
		}
		if result.RowsAffected() == 0 {
			// Only acknowledge an identical retry. Different edits must stay on the device.
			var existing int32
			err = tx.QueryRow(ctx, `SELECT id FROM workout WHERE user_id=$1 AND assistant_draft_id=$2 AND assistant_save_hash=$3`, userID, source, reformatted.AssistantSaveHash).Scan(&existing)
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, errDraftUnavailable
			}
			return existing, err
		}
	}
	if reformatted.SaveKey != "" {
		// Competing saves of one draft wait here, then see the committed workout.
		if err := qtx.LockTrainingWrites(ctx, userID); err != nil {
			return 0, fmt.Errorf("lock training writes: %w", err)
		}
		var existing int32
		var same bool
		err := tx.QueryRow(ctx, `SELECT id, save_hash=$3 FROM workout WHERE user_id=$1 AND save_key=$2::uuid`, userID, reformatted.SaveKey, reformatted.SaveHash).Scan(&existing, &same)
		switch {
		case err == nil && same:
			return existing, nil
		case err == nil:
			// Never acknowledge edits that were not stored.
			return 0, errSaveKeyReused
		case !errors.Is(err, pgx.ErrNoRows):
			return 0, fmt.Errorf("look up saved workout draft: %w", err)
		}
	}
	workoutID, err := saveReformattedWorkoutTx(ctx, qtx, wr.logger, wr.exerciseRepo, reformatted, userID)
	if err != nil {
		return 0, err
	}

	if source != "" {
		result, err := tx.Exec(ctx, `UPDATE workout SET assistant_draft_id=$1, assistant_save_hash=$2 WHERE id=$3 AND user_id=$4`, source, reformatted.AssistantSaveHash, workoutID, userID)
		if err != nil {
			return 0, err
		}
		if result.RowsAffected() != 1 {
			return 0, errors.New("could not link workout to assistant draft")
		}
	}
	if reformatted.SaveKey != "" {
		if _, err := tx.Exec(ctx, `UPDATE workout SET save_key=$1::uuid, save_hash=$2 WHERE id=$3 AND user_id=$4`, reformatted.SaveKey, reformatted.SaveHash, workoutID, userID); err != nil {
			return 0, fmt.Errorf("link workout to its draft: %w", err)
		}
	}
	// Commit the transaction
	if err := tx.Commit(ctx); err != nil {
		wr.logger.Error("failed to commit transaction", "error", err)
		return 0, fmt.Errorf("failed to commit transaction: %w", err)
	}

	return workoutID, nil
}

// MARK: UpdateWorkout (PUT endpoint)
// Updates workout metadata (date/notes) and exercises/sets
// Uses a replace strategy for exercises/sets (deletes existing and recreates)
func (wr *workoutRepository) UpdateWorkout(ctx context.Context, id int32, reformatted *ReformattedRequest, userID string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Convert to PG types
	pgData, err := convertToPGTypes(reformatted)
	if err != nil {
		wr.logger.Error("failed to convert to PG types for update", "error", err)
		return fmt.Errorf("failed to convert to PG types: %w", err)
	}

	// Start transaction
	tx, err := wr.conn.Begin(ctx)
	if err != nil {
		wr.logger.Error("failed to begin transaction for update", "error", err)
		return fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	// Create queries instance with transaction
	qtx := wr.queries.WithTx(tx)

	if err := qtx.LockTrainingWrites(ctx, userID); err != nil {
		return fmt.Errorf("lock training writes: %w", err)
	}

	var expectedVersion pgtype.Int4
	if reformatted.ExpectedVersion != nil {
		expectedVersion = pgtype.Int4{Int32: *reformatted.ExpectedVersion, Valid: true}
	}

	// Omitted and JSON null text fields retain their previous values. An explicit
	// empty string is present, but converts to SQL NULL to clear the value.
	_, err = qtx.UpdateWorkout(ctx, db.UpdateWorkoutParams{
		ExpectedVersion:    expectedVersion,
		EditHash:           reformatted.EditHash,
		DurationSeconds:    pgData.Workout.DurationSeconds,
		ID:                 id,
		Date:               pgData.Workout.Date,
		Notes:              pgData.Workout.Notes,
		UpdateNotes:        reformatted.Workout.Notes != nil,
		WorkoutFocus:       pgData.Workout.WorkoutFocus,
		UpdateWorkoutFocus: reformatted.Workout.WorkoutFocus != nil,
		UserID:             userID,
	})
	if errors.Is(err, pgx.ErrNoRows) && expectedVersion.Valid {
		var repeated bool
		lookupErr := tx.QueryRow(ctx, `SELECT COALESCE(edit_hash=$3, false) FROM workout WHERE id=$1 AND user_id=$2`, id, userID, reformatted.EditHash).Scan(&repeated)
		switch {
		case lookupErr == nil && repeated:
			// This edit is already stored; its first reply was lost.
			return nil
		case lookupErr == nil:
			return errWorkoutChanged
		case !errors.Is(lookupErr, pgx.ErrNoRows):
			return fmt.Errorf("look up changed workout: %w", lookupErr)
		}
	}
	if err != nil {
		// Check for RLS violations
		if db.IsRowLevelSecurityError(err) {
			wr.logger.Error("update workout failed - RLS policy violation",
				"error", err,
				"workout_id", id,
				"user_id", userID,
				"error_type", "rls_violation")
		} else {
			wr.logger.Error("update workout failed",
				"workout_id", id,
				"user_id", userID,
				"error", err)
		}
		return fmt.Errorf("failed to update workout (id: %d): %w", id, err)
	}

	// The database clears provenance on timestamp-only changes, including
	// writes from an older server. Apply deliberate intent separately so even
	// a new timestamp with the same calendar day is retained. The first
	// update holds the row lock until both writes (and the sets) commit.
	if reformatted.Workout.DateIntentPresent || reformatted.Workout.DateIntent != nil {
		if err := qtx.SetWorkoutDateIntent(ctx, db.SetWorkoutDateIntentParams{
			ID: id, UserID: userID, DateIntent: pgData.Workout.DateIntent, CalendarDate: pgData.Workout.CalendarDate,
		}); err != nil {
			return fmt.Errorf("failed to set workout date intent (id: %d): %w", id, err)
		}
	}

	wr.logger.Info("workout metadata updated successfully",
		"workout_id", id,
		"user_id", userID)

	// Step 2: Handle exercise/set updates (replace strategy - delete all and recreate)
	if len(reformatted.Exercises) > 0 {
		wr.logger.Info("processing exercise/set updates",
			"workout_id", id,
			"exercise_count", len(reformatted.Exercises))

		// Delete all existing sets for this workout
		if err := qtx.DeleteSetsByWorkout(ctx, db.DeleteSetsByWorkoutParams{
			WorkoutID: id,
			UserID:    userID,
		}); err != nil {
			wr.logger.Error("failed to delete existing sets", "error", err, "workout_id", id)
			return fmt.Errorf("failed to delete existing sets: %w", err)
		}
		wr.logger.Info("deleted existing sets for workout", "workout_id", id)

		// Get or create exercises and build exercise name->ID mapping
		exerciseMap, err := getOrCreateExercises(ctx, wr.logger, wr.exerciseRepo, qtx, pgData.Exercises, userID)
		if err != nil {
			wr.logger.Error("failed to get/create exercises for update", "error", err)
			return fmt.Errorf("failed to get/create exercises: %w", err)
		}

		// Insert new sets
		if err := insertSets(ctx, wr.logger, qtx, pgData.Sets, id, exerciseMap, userID); err != nil {
			wr.logger.Error("failed to insert new sets", "error", err)
			return fmt.Errorf("failed to insert new sets: %w", err)
		}

		// If this workout currently owns any historical 1RM, recompute after the replace update.
		if err := wr.recomputeHistorical1rmForExercisesSourcedFromWorkout(ctx, qtx, id, userID); err != nil {
			wr.logger.Error("failed to recompute historical 1RM after workout update", "error", err, "workout_id", id)
			return fmt.Errorf("failed to recompute historical 1RM after workout update: %w", err)
		}

		// Update historical 1RM from this workout (auto PR detection).
		if err := updateHistorical1rmFromWorkout(ctx, qtx, id, userID); err != nil {
			wr.logger.Error("failed to update historical 1RM from workout", "error", err, "workout_id", id)
			return fmt.Errorf("failed to update historical 1RM from workout: %w", err)
		}

		wr.logger.Info("successfully updated exercises and sets",
			"workout_id", id,
			"exercises_processed", len(reformatted.Exercises),
			"sets_created", len(pgData.Sets))
	}

	// Commit the transaction
	if err := tx.Commit(ctx); err != nil {
		wr.logger.Error("failed to commit update transaction", "error", err)
		return fmt.Errorf("failed to commit transaction: %w", err)
	}

	return nil
}

// MARK: DeleteWorkout
// Deletes a workout and all associated sets (CASCADE delete automatically handles sets)
func (wr *workoutRepository) DeleteWorkout(ctx context.Context, id int32, userID string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Delete can invalidate historical 1RM values sourced from this workout.
	// Keep it transactional so cascade deletes and recomputes are consistent.
	tx, err := wr.conn.Begin(ctx)
	if err != nil {
		wr.logger.Error("failed to begin transaction for delete", "error", err)
		return fmt.Errorf("failed to begin delete transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	qtx := wr.queries.WithTx(tx)

	if err := qtx.LockTrainingWrites(ctx, userID); err != nil {
		return fmt.Errorf("lock training writes: %w", err)
	}

	// Identify exercises whose PR is currently attributed to this workout.
	exerciseIDs, err := qtx.ListExercisesWithHistorical1RMSourceWorkout(ctx, db.ListExercisesWithHistorical1RMSourceWorkoutParams{
		UserID: userID,
		Historical1rmSourceWorkoutID: pgtype.Int4{
			Int32: id,
			Valid: true,
		},
	})
	if err != nil {
		wr.logger.Error("failed to list exercises with historical 1RM sourced from workout", "error", err, "workout_id", id)
		return fmt.Errorf("failed to list exercises with historical 1RM sourced from workout: %w", err)
	}

	// Clear/recompute PR attribution *before* deleting to satisfy FK constraint.
	for _, exerciseID := range exerciseIDs {
		if err := exercise.RecomputeHistorical1RM(ctx, qtx, exerciseID, pgtype.Int4{Int32: id, Valid: true}, userID); err != nil {
			wr.logger.Error("failed to recompute historical 1RM before workout delete", "error", err, "exercise_id", exerciseID, "workout_id", id)
			return fmt.Errorf("failed to recompute historical 1RM before workout delete: %w", err)
		}
	}

	// Delete the workout - CASCADE will automatically delete associated sets.
	if err := qtx.DeleteWorkout(ctx, db.DeleteWorkoutParams{
		ID:     id,
		UserID: userID,
	}); err != nil {
		// Check for RLS violations
		if db.IsRowLevelSecurityError(err) {
			wr.logger.Error("delete workout failed - RLS policy violation",
				"error", err,
				"workout_id", id,
				"user_id", userID,
				"error_type", "rls_violation")
		} else {
			wr.logger.Error("delete workout failed",
				"workout_id", id,
				"user_id", userID,
				"error", err)
		}
		return fmt.Errorf("failed to delete workout (id: %d): %w", id, err)
	}

	if err := tx.Commit(ctx); err != nil {
		wr.logger.Error("failed to commit delete transaction", "error", err)
		return fmt.Errorf("failed to commit delete transaction: %w", err)
	}

	wr.logger.Info("workout deleted successfully (sets cascaded)",
		"workout_id", id,
		"user_id", userID)

	return nil
}

var _ WorkoutRepository = (*workoutRepository)(nil)
