package workout

import (
	"bytes"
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
	"github.com/Andrewy-gh/fittrack/server/internal/testutils"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWorkoutFocus_Integration(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping integration test in short mode")
	}

	pool, cleanup := setupTestDatabaseForWorkoutFocus(t)
	defer cleanup()

	// Setup test data
	userID := "focus-test-user"

	// Initialize components with real database
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	validator := validator.New()
	queries := db.New(pool)

	// Initialize repositories
	exerciseRepo := exercise.NewRepository(logger, queries, pool)
	workoutRepo := NewRepository(logger, queries, pool, exerciseRepo)
	workoutService := NewService(logger, workoutRepo)
	handler := NewHandler(logger, validator, workoutService)

	t.Run("CreateWorkout_WithFocus", func(t *testing.T) {
		ctx := testutils.SetTestUserContext(context.Background(), t, pool, userID)
		ctx = user.WithContext(ctx, userID)

		createReq := CreateWorkoutRequest{
			Date:         "2023-01-15T10:00:00Z",
			WorkoutFocus: stringPtrHelper("Upper Body Focus"),
			Exercises: []ExerciseInput{
				{
					Name: "Bench Press",
					Sets: []SetInput{
						{Reps: 10, SetType: "working"},
					},
				},
			},
		}

		body, _ := json.Marshal(createReq)
		req := httptest.NewRequest("POST", "/api/workouts", bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)

		w := httptest.NewRecorder()
		handler.CreateWorkout(w, req)

		assert.Equal(t, http.StatusOK, w.Code)

		// Verify that the workout was created successfully by checking the response
		var result map[string]bool
		err := json.Unmarshal(w.Body.Bytes(), &result)
		assert.NoError(t, err)
		assert.True(t, result["success"])

		// Verify the workout was created with the focus by querying the database directly
		var actualFocus string
		var actualFocusValid bool
		err = pool.QueryRow(ctx, "SELECT workout_focus, workout_focus IS NOT NULL FROM workout WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
			userID).Scan(&actualFocus, &actualFocusValid)
		assert.NoError(t, err)
		assert.Equal(t, "Upper Body Focus", actualFocus)
		assert.True(t, actualFocusValid)
	})

	t.Run("UpdateWorkout_Focus", func(t *testing.T) {
		// Create a workout first
		ctx := testutils.SetTestUserContext(context.Background(), t, pool, userID)
		ctx = user.WithContext(ctx, userID)

		// Create a workout
		createReq := CreateWorkoutRequest{
			Date: "2023-01-15T10:00:00Z",
			Exercises: []ExerciseInput{
				{
					Name: "Squats",
					Sets: []SetInput{
						{Reps: 10, SetType: "working"},
					},
				},
			},
		}

		body, _ := json.Marshal(createReq)
		req := httptest.NewRequest("POST", "/api/workouts", bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)

		w := httptest.NewRecorder()
		handler.CreateWorkout(w, req)

		assert.Equal(t, http.StatusOK, w.Code)

		// Get the created workout ID by querying the database directly since CreateWorkout doesn't return the workout object
		var workoutID int32
		err := pool.QueryRow(ctx, "SELECT id FROM workout WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", userID).Scan(&workoutID)
		require.NoError(t, err)

		// Update the workout with focus
		updateReq := UpdateWorkoutRequest{
			Date:         "2023-01-15T10:00:00Z", // Date is required
			WorkoutFocus: stringPtrHelper("Leg Day Focus"),
			Exercises: []ExerciseInput{
				{
					Name: "placeholder",
					Sets: []SetInput{{Reps: 1, SetType: "working"}},
				},
			},
		}

		body, _ = json.Marshal(updateReq)
		req = httptest.NewRequest("PUT", fmt.Sprintf("/api/workouts/%d", workoutID), bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)
		req.SetPathValue("id", fmt.Sprintf("%d", workoutID))

		w = httptest.NewRecorder()
		handler.UpdateWorkout(w, req)

		assert.Equal(t, http.StatusNoContent, w.Code)

		// Verify the update by checking the workout directly from database
		var actualFocus string
		var actualFocusValid bool
		err = pool.QueryRow(ctx, "SELECT workout_focus, workout_focus IS NOT NULL FROM workout WHERE id = $1 AND user_id = $2",
			workoutID, userID).Scan(&actualFocus, &actualFocusValid)
		assert.NoError(t, err)
		assert.Equal(t, "Leg Day Focus", actualFocus)
		assert.True(t, actualFocusValid)
	})

	t.Run("ListWorkouts_WithFocus", func(t *testing.T) {
		ctx := testutils.SetTestUserContext(context.Background(), t, pool, userID)
		ctx = user.WithContext(ctx, userID)

		req := httptest.NewRequest("GET", "/api/workouts", nil).WithContext(ctx)
		w := httptest.NewRecorder()
		handler.ListWorkouts(w, req)

		assert.Equal(t, http.StatusOK, w.Code)
		assert.Equal(t, "application/json", w.Header().Get("Content-Type"))

		var workouts []db.Workout
		err := json.Unmarshal(w.Body.Bytes(), &workouts)
		assert.NoError(t, err)
		assert.NotEmpty(t, workouts)

		// Find the workout with focus
		var found bool
		for _, workout := range workouts {
			if workout.WorkoutFocus.Valid && workout.WorkoutFocus.String == "Leg Day Focus" {
				found = true
				break
			}
		}
		assert.True(t, found, "Should find workout with focus in list")
	})

	t.Run("GetWorkoutWithSets_WithFocus", func(t *testing.T) {
		ctx := testutils.SetTestUserContext(context.Background(), t, pool, userID)
		ctx = user.WithContext(ctx, userID)

		// Get the workout with focus
		var workoutID int32
		err := pool.QueryRow(ctx, "SELECT id FROM workout WHERE workout_focus = $1 AND user_id = $2",
			"Leg Day Focus", userID).Scan(&workoutID)
		require.NoError(t, err)

		req := httptest.NewRequest("GET", fmt.Sprintf("/api/workouts/%d", workoutID), nil)
		req = req.WithContext(ctx)
		req.SetPathValue("id", fmt.Sprintf("%d", workoutID))

		w := httptest.NewRecorder()
		handler.GetWorkoutWithSets(w, req)

		assert.Equal(t, http.StatusOK, w.Code)
		assert.Equal(t, "application/json", w.Header().Get("Content-Type"))

		var workout WorkoutDetailResponse
		err = json.Unmarshal(w.Body.Bytes(), &workout)
		assert.NoError(t, err)
		assert.NotEmpty(t, workout.Sets)
		assert.Equal(t, "Leg Day Focus", *workout.Sets[0].WorkoutFocus)
	})
}

func stringPtrHelper(s string) *string {
	return &s
}

// Helper functions for integration tests

func setupTestDatabaseForWorkoutFocus(t *testing.T) (*pgxpool.Pool, func()) {
	t.Helper()

	// Use the same setup as other integration tests
	pool, cleanup := setupTestDatabase(t)

	// Setup specific test users if needed
	setupSpecificTestUsersForFocus(t, pool)

	return pool, func() {
		cleanupSpecificTestUsersForFocus(t, pool)
		cleanup()
	}
}

func setupSpecificTestUsersForFocus(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	userIDs := []string{"focus-test-user"}
	setupSpecificTestUsers(t, pool, userIDs)
}

func cleanupSpecificTestUsersForFocus(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	userIDs := []string{"focus-test-user"}
	cleanupSpecificTestUsers(t, pool, userIDs)
}
