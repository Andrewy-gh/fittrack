package workout

import (
	"errors"
	"github.com/Andrewy-gh/fittrack/server/internal/workoutday"
	"log/slog"
	"net/http"

	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/recommendation"
	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/go-playground/validator/v10"
)

type WorkoutHandler struct {
	logger         *slog.Logger
	validator      *validator.Validate
	workoutService *WorkoutService
}

func NewHandler(logger *slog.Logger, validator *validator.Validate, workoutService *WorkoutService) *WorkoutHandler {
	return &WorkoutHandler{
		logger:         logger,
		validator:      validator,
		workoutService: workoutService,
	}
}

// MARK: ListWorkouts
// ListWorkouts godoc
// @Summary List workouts
// @Description Get all workouts for the authenticated user
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Success 200 {array} workout.WorkoutResponse
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts [get]
func (h *WorkoutHandler) ListWorkouts(w http.ResponseWriter, r *http.Request) {
	workouts, err := h.workoutService.ListWorkouts(r.Context())
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to list workouts", err)
		}
		return
	}

	items := make([]workoutListItem, 0, len(workouts))
	for _, workout := range workouts {
		items = append(items, workoutListItem{
			AssistantDraftID: workout.AssistantDraftID.String,
			DurationSeconds:  workout.DurationSeconds,
			ID:               workout.ID, Date: workout.Date, Notes: workout.Notes, WorkoutFocus: workout.WorkoutFocus,
			RecommendationContext: workout.RecommendationContext, CreatedAt: workout.CreatedAt,
			UpdatedAt: workout.UpdatedAt, UserID: workout.UserID,
			DateIntent: workoutday.FromStorage(workout.DateIntent, workout.CalendarDate),
		})
	}
	if err := response.JSON(w, http.StatusOK, items); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: ListWorkoutFocusValues
// ListWorkoutFocusValues godoc
// @Summary List workout focus values
// @Description Get all distinct workout focus values for the authenticated user. Returns 200 OK with an empty array if no workout focus values exist.
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Success 200 {array} string
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/focus-values [get]
func (h *WorkoutHandler) ListWorkoutFocusValues(w http.ResponseWriter, r *http.Request) {
	focusValues, err := h.workoutService.ListWorkoutFocusValues(r.Context())
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to list workout focus values", err)
		}
		return
	}

	// Ensure we always return an empty slice, not nil
	if focusValues == nil {
		focusValues = []string{}
	}

	if err := response.JSON(w, http.StatusOK, focusValues); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetNewWorkoutContext
// GetNewWorkoutContext godoc
// @Summary Get new workout context
// @Description Get the newest reusable workout per focus area plus the latest workout note for the authenticated user.
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Success 200 {object} workout.NewWorkoutContextResponse
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/new-workout-context [get]
func (h *WorkoutHandler) GetNewWorkoutContext(w http.ResponseWriter, r *http.Request) {
	context, err := h.workoutService.GetNewWorkoutContext(r.Context())
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get new workout context", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, context); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetContributionData
// GetContributionData godoc
// @Summary Get contribution graph data
// @Description Get complete workout contribution history, including daily working set counts and intensity levels (0-4) for analytics visualizations
// @Param timezone query string false "IANA timezone for explicit instant workouts"
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Success 200 {object} workout.ContributionDataResponse
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/contribution-data [get]
func (h *WorkoutHandler) GetContributionData(w http.ResponseWriter, r *http.Request) {
	zone := r.URL.Query().Get("timezone")
	ctx, ok := request.WithTimezone(r.Context(), zone)
	if !ok || (r.URL.Query().Has("timezone") && zone == "") {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "timezone must be an explicit IANA timezone", nil)
		return
	}
	contributionData, err := h.workoutService.GetContributionData(ctx)
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get contribution data", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, contributionData); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetWorkoutWithSets
// GetWorkoutWithSets godoc
// @Summary Get workout with sets
// @Description Get a specific workout with all its sets and exercises
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Workout ID"
// @Success 200 {object} workout.WorkoutDetailResponse
// @Failure 400 {object} response.ErrorResponse "Bad Request"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/{id} [get]
func (h *WorkoutHandler) GetWorkoutWithSets(w http.ResponseWriter, r *http.Request) {
	workoutID, ok := h.decodeWorkoutID(w, r)
	if !ok {
		return
	}

	workoutWithSets, err := h.workoutService.GetWorkoutWithSets(r.Context(), workoutID)
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound
		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get workout with sets", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, workoutWithSets); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: CreateWorkout
// CreateWorkout godoc
// @Summary Create a new workout
// @Description Create a new workout with exercises and sets
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Param request body workout.CreateWorkoutHTTPBody true "Workout data"
// @Success 200 {object} response.SuccessResponse
// @Failure 400 {object} response.ErrorResponse "Bad Request"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Failure 409 {object} response.ErrorResponse "Suggestion already logged or removed"
// @Router /workouts [post]
func (h *WorkoutHandler) CreateWorkout(w http.ResponseWriter, r *http.Request) {
	var req CreateWorkoutHTTPBody
	if err := decodeStrictJSON(w, r, &req); err != nil {
		response.InvalidRequestJSON(w, r, h.logger, "failed to decode request body", err)
		return
	}

	if err := h.validator.Struct(req); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "validation error occurred", err)
		return
	}

	if _, err := h.workoutService.createWorkout(r.Context(), req); err != nil {
		if errors.Is(err, errDraftUnavailable) {
			response.ErrorJSON(w, r, h.logger, http.StatusConflict, err.Error(), nil)
			return
		}
		if errors.Is(err, ErrInvalidCatalog) || errors.Is(err, ErrInvalidSetNumeric) || errors.Is(err, ErrInvalidTiming) || errors.Is(err, ErrInvalidDateIntent) {
			response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, err.Error(), nil)
			return
		}
		if errors.Is(err, recommendation.ErrInvalidContext) {
			response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "invalid recommendation context", err)
			return
		}
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to create workout", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, map[string]bool{"success": true}); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: UpdateWorkout
// UpdateWorkout godoc
// @Summary Update an existing workout (full replacement)
// @Description Updates a workout using full replacement semantics. The client must provide the complete workout data including date and at least one exercise with sets. This endpoint replaces the entire workout, deleting existing exercises/sets and creating new ones. For partial updates, PATCH will be implemented in a future version. Returns 204 No Content on success.
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Workout ID"
// @Param request body workout.UpdateWorkoutRequest true "Complete workout data for replacement"
// @Success 204 "No Content - Workout updated successfully"
// @Failure 400 {object} response.ErrorResponse "Bad Request - Invalid input or validation error"
// @Failure 401 {object} response.ErrorResponse "Unauthorized - Invalid token"
// @Failure 404 {object} response.ErrorResponse "Not Found - Workout not found or doesn't belong to user"
// @Failure 409 {object} response.ErrorResponse "Conflict - Historical 1RM cannot represent the best existing set"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/{id} [put]
func (h *WorkoutHandler) UpdateWorkout(w http.ResponseWriter, r *http.Request) {
	workoutID, ok := h.decodeWorkoutID(w, r)
	if !ok {
		return
	}

	var req UpdateWorkoutRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		response.InvalidRequestJSON(w, r, h.logger, "failed to decode request body", err)
		return
	}

	// Validate the request using struct validation tags
	if err := h.validator.Struct(req); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "validation error occurred", err)
		return
	}

	// Delegate to service layer for business logic
	if err := h.workoutService.UpdateWorkout(r.Context(), workoutID, req); err != nil {
		if errors.Is(err, ErrInvalidCatalog) || errors.Is(err, ErrInvalidSetNumeric) || errors.Is(err, ErrInvalidTiming) || errors.Is(err, ErrInvalidDateIntent) {
			response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, err.Error(), nil)
			return
		}
		// Handle different error types with appropriate HTTP status codes
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound
		var errConflict *apperrors.Historical1RMConflict

		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		case errors.As(err, &errConflict):
			response.ErrorJSON(w, r, h.logger, http.StatusConflict, errConflict.Error(), nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to update workout", err)
		}
		return
	}

	// Success: Return 204 No Content
	w.WriteHeader(http.StatusNoContent)
	// No body content for 204 response
}

// MARK: DeleteWorkout
// DeleteWorkout godoc
// @Summary Delete a workout
// @Description Delete a specific workout and all its associated sets. Only the owner of the workout can delete it.
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Workout ID"
// @Success 204 "No Content - Workout deleted successfully"
// @Failure 400 {object} response.ErrorResponse "Bad Request - Invalid workout ID"
// @Failure 401 {object} response.ErrorResponse "Unauthorized - Invalid token"
// @Failure 404 {object} response.ErrorResponse "Not Found - Workout not found or doesn't belong to user"
// @Failure 409 {object} response.ErrorResponse "Conflict - Historical 1RM cannot represent the best existing set"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/{id} [delete]
func (h *WorkoutHandler) DeleteWorkout(w http.ResponseWriter, r *http.Request) {
	workoutID, ok := h.decodeWorkoutID(w, r)
	if !ok {
		return
	}

	// Delegate to service layer for business logic
	if err := h.workoutService.DeleteWorkout(r.Context(), workoutID); err != nil {
		// Handle different error types with appropriate HTTP status codes
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound
		var errConflict *apperrors.Historical1RMConflict

		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		case errors.As(err, &errConflict):
			response.ErrorJSON(w, r, h.logger, http.StatusConflict, errConflict.Error(), nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to delete workout", err)
		}
		return
	}

	// Success: Return 204 No Content
	w.WriteHeader(http.StatusNoContent)
	// No body content for 204 response
}
