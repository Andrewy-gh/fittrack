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
	"strconv"
	"strings"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/assert"
)

func TestWorkoutHandler_UpdateWorkout(t *testing.T) {
	const validDate = "2023-01-15T10:00:00Z"
	const validExercises = `[{"name":"Squat","sets":[{"reps":8,"setType":"working"}]}]`
	tests := []struct {
		name, body, wantError string
	}{
		{"unknown field", `{"date":"` + validDate + `","exercises":` + validExercises + `,"unexpected":true}`, "failed to decode request body"},
		{"invalid date", `{"date":"invalid","exercises":` + validExercises + `}`, "validation error occurred"},
		{"oversized notes", `{"date":"` + validDate + `","notes":"` + strings.Repeat("x", 500) + `","exercises":` + validExercises + `}`, "validation error occurred"},
		{"missing exercise name", `{"date":"` + validDate + `","exercises":[{"sets":[{"reps":8,"setType":"working"}]}]}`, "validation error occurred"},
		{"missing set fields", `{"date":"` + validDate + `","exercises":[{"name":"Squat","sets":[{}]}]}`, "validation error occurred"},
	}

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := NewHandler(logger, validator.New(), nil)
	ctx := user.WithContext(context.Background(), "test-user-id")
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPut, "/api/workouts/1", strings.NewReader(tt.body)).WithContext(ctx)
			req.SetPathValue("id", "1")
			w := httptest.NewRecorder()

			handler.UpdateWorkout(w, req)

			assert.Equal(t, http.StatusBadRequest, w.Code)
			var resp errorResponse
			if assert.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp)) {
				assert.Contains(t, resp.Message, tt.wantError)
			}
		})
	}
}

func TestWorkoutHandler_UpdateWorkout_Integration(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping integration test in short mode")
	}

	pool, cleanup := setupTestDatabase(t)
	defer cleanup()

	// Setup test data
	userAID := "test-user-a"
	userBID := "test-user-b"

	// Create test workout for User A
	workoutID := setupTestWorkout(t, pool, userAID, "Original workout")

	// Initialize components with real database
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	validator := validator.New()
	queries := db.New(pool)

	// Initialize repositories
	exerciseRepo := exercise.NewRepository(logger, queries, pool)
	workoutRepo := NewRepository(logger, queries, pool, exerciseRepo)
	workoutService := NewService(logger, workoutRepo)
	handler := NewHandler(logger, validator, workoutService)

	t.Run("UserA_CanUpdateOwnWorkout", func(t *testing.T) {
		ctx := setTestUserContext(context.Background(), t, pool, userAID)
		ctx = user.WithContext(ctx, userAID)

		updateReq := UpdateWorkoutRequest{
			Date:  "2023-01-15T10:00:00Z",
			Notes: stringPtr("Updated notes via integration test"),
			Exercises: []ExerciseInput{
				{
					Name: "placeholder",
					Sets: []SetInput{{Reps: 1, SetType: "working"}},
				},
			},
		}

		body, _ := json.Marshal(updateReq)
		req := httptest.NewRequest("PUT", fmt.Sprintf("/api/workouts/%d", workoutID), bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)
		req.SetPathValue("id", strconv.Itoa(int(workoutID)))

		w := httptest.NewRecorder()
		handler.UpdateWorkout(w, req)

		assert.Equal(t, http.StatusNoContent, w.Code)

		// Verify the update by checking the workout directly from database
		// Since our test workout has no sets, GetWorkoutWithSets would return empty
		// Let's create a workout with sets in this test, or verify via database directly
		var actualNotes string
		err := pool.QueryRow(ctx, "SELECT notes FROM workout WHERE id = $1 AND user_id = $2",
			workoutID, userAID).Scan(&actualNotes)
		assert.NoError(t, err)
		assert.Equal(t, "Updated notes via integration test", actualNotes)
	})

	t.Run("UserB_CannotUpdateUserA_Workout", func(t *testing.T) {
		ctx := setTestUserContext(context.Background(), t, pool, userBID)
		ctx = user.WithContext(ctx, userBID)

		updateReq := UpdateWorkoutRequest{
			Date:  "2023-01-15T10:00:00Z",
			Notes: stringPtr("Malicious update attempt from User B"),
			Exercises: []ExerciseInput{
				{
					Name: "placeholder",
					Sets: []SetInput{{Reps: 1, SetType: "working"}},
				},
			},
		}

		body, _ := json.Marshal(updateReq)
		req := httptest.NewRequest("PUT", fmt.Sprintf("/api/workouts/%d", workoutID), bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)
		req.SetPathValue("id", strconv.Itoa(int(workoutID)))

		w := httptest.NewRecorder()
		handler.UpdateWorkout(w, req)

		// Should fail due to RLS - workout not found for userB
		assert.Equal(t, http.StatusNotFound, w.Code)

		// Double-check userA's workout was not modified
		ctxA := setTestUserContext(context.Background(), t, pool, userAID)
		ctxA = user.WithContext(ctxA, userAID)

		// Verify via direct database query that the workout was not modified
		var actualNotes string
		err := pool.QueryRow(ctxA, "SELECT notes FROM workout WHERE id = $1 AND user_id = $2",
			workoutID, userAID).Scan(&actualNotes)
		assert.NoError(t, err)
		assert.NotEqual(t, "Malicious update attempt from User B", actualNotes)
	})

	t.Run("Exercise_And_Set_Updates", func(t *testing.T) {
		ctx := setTestUserContext(context.Background(), t, pool, userAID)
		ctx = user.WithContext(ctx, userAID)

		// Create a complex update with exercises and sets
		updateReq := UpdateWorkoutRequest{
			Date:  "2023-01-15T10:00:00Z",
			Notes: stringPtr("Updated with new exercises"),
			Exercises: []ExerciseInput{
				{
					Name: "Bench Press",
					Sets: []SetInput{
						{Weight: float64Ptr(135), Reps: 10, SetType: "warmup"},
						{Weight: float64Ptr(185), Reps: 8, SetType: "working"},
						{Weight: float64Ptr(225), Reps: 5, SetType: "working"},
					},
				},
				{
					Name: "Squats",
					Sets: []SetInput{
						{Weight: float64Ptr(95), Reps: 10, SetType: "warmup"},
						{Weight: float64Ptr(135), Reps: 8, SetType: "working"},
					},
				},
			},
		}

		body, _ := json.Marshal(updateReq)
		req := httptest.NewRequest("PUT", fmt.Sprintf("/api/workouts/%d", workoutID), bytes.NewBuffer(body))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)
		req.SetPathValue("id", strconv.Itoa(int(workoutID)))

		w := httptest.NewRecorder()
		handler.UpdateWorkout(w, req)

		assert.Equal(t, http.StatusNoContent, w.Code)

		// Order columns are now automatically populated by the UpdateWorkout method
		// No manual backfill needed since our implementation handles ordering

		// Verify the update by getting the workout and checking exercises and sets
		getReq := httptest.NewRequest("GET", fmt.Sprintf("/api/workouts/%d", workoutID), nil)
		getReq = getReq.WithContext(ctx)
		getReq.SetPathValue("id", strconv.Itoa(int(workoutID)))

		getW := httptest.NewRecorder()
		handler.GetWorkoutWithSets(getW, getReq)

		var workout WorkoutDetailResponse
		err := json.Unmarshal(getW.Body.Bytes(), &workout)
		assert.NoError(t, err)

		// Group sets by exercise
		exerciseSets := make(map[string][]WorkoutWithSetsResponse)
		for _, row := range workout.Sets {
			if row.ExerciseName != "" {
				exerciseSets[row.ExerciseName] = append(
					exerciseSets[row.ExerciseName], row)
			}
		}

		// Check for Bench Press and its 3 sets
		benchSets, hasBench := exerciseSets["Bench Press"]
		assert.True(t, hasBench, "Bench Press exercise should exist")
		assert.Len(t, benchSets, 3, "Bench Press should have 3 sets")

		// Check for Squats and its 2 sets
		squatSets, hasSquats := exerciseSets["Squats"]
		assert.True(t, hasSquats, "Squats exercise should exist")
		assert.Len(t, squatSets, 2, "Squats should have 2 sets")
	})
}

// Helper function for string pointers
func stringPtr(s string) *string {
	return &s
}

// Helper function for float64 pointers
func float64Ptr(f float64) *float64 {
	return &f
}
