package exercise

import (
	"errors"
	"log/slog"
	"net/http"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/go-playground/validator/v10"
)

// ExerciseHandler handles exercise HTTP requests
type ExerciseHandler struct {
	logger          *slog.Logger
	validator       *validator.Validate
	exerciseService *ExerciseService
}

func NewHandler(logger *slog.Logger, validator *validator.Validate, exerciseService *ExerciseService) *ExerciseHandler {
	return &ExerciseHandler{
		logger:          logger,
		validator:       validator,
		exerciseService: exerciseService,
	}
}

// MARK: ListExercises
// ListExercises godoc
// @Summary List exercises
// @Description Get all exercises for the authenticated user
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Success 200 {array} exercise.ExerciseResponse
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises [get]
func (h *ExerciseHandler) ListExercises(w http.ResponseWriter, r *http.Request) {
	exercises, err := h.exerciseService.ListExercises(r.Context())
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to list exercises", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, exercises); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetExerciseWithSets
// GetExerciseWithSets godoc
// @Summary Get exercise with sets
// @Description Get a specific exercise (metadata) plus all its sets from workouts. Sets is empty when exercise exists but has no sets.
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Exercise ID"
// @Success 200 {object} exercise.ExerciseDetailResponse "Success (sets may be empty)"
// @Failure 400 {object} response.ErrorResponse "Bad Request"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 404 {object} response.ErrorResponse "Not Found - Exercise not found or doesn't belong to user"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises/{id} [get]
func (h *ExerciseHandler) GetExerciseWithSets(w http.ResponseWriter, r *http.Request) {
	exerciseID, ok := h.decodeExerciseID(w, r)
	if !ok {
		return
	}

	exerciseWithSets, err := h.exerciseService.GetExerciseWithSets(r.Context(), exerciseID)
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound

		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get exercise with sets", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, exerciseWithSets); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetOrCreateExercise
// GetOrCreateExercise godoc
// @Summary Get or create exercise
// @Description Get an existing exercise by name or create it if it doesn't exist. catalog_id links a new exercise to a catalog entry and never changes an existing one.
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param request body exercise.CreateExerciseRequest true "Exercise data"
// @Success 200 {object} exercise.CreateExerciseResponse
// @Failure 400 {object} response.ErrorResponse "Bad Request"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises [post]
func (h *ExerciseHandler) GetOrCreateExercise(w http.ResponseWriter, r *http.Request) {
	var req CreateExerciseRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		response.InvalidRequestJSON(w, r, h.logger, "failed to decode request body", err)
		return
	}

	if err := h.validator.Struct(&req); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "validation failed", err)
		return
	}

	exercise, err := h.exerciseService.GetOrCreateExercise(r.Context(), req.Name, req.CatalogID)
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else if errors.Is(err, errInvalidCatalog) {
			response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, errInvalidCatalog.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get or create exercise", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, exercise); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetRecentSetsForExercise
// GetRecentSetsForExercise godoc
// @Summary Get recent sets for exercise
// @Description Get the 3 most recent sets for a specific exercise. Returns empty array when exercise has no sets.
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Exercise ID"
// @Success 200 {array} exercise.RecentSetsResponse "Success (may be empty array)"
// @Failure 400 {object} response.ErrorResponse "Bad Request"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises/{id}/recent-sets [get]
func (h *ExerciseHandler) GetRecentSetsForExercise(w http.ResponseWriter, r *http.Request) {
	exerciseID, ok := h.decodeExerciseID(w, r)
	if !ok {
		return
	}

	sets, err := h.exerciseService.GetRecentSetsForExercise(r.Context(), exerciseID)
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		if errors.As(err, &errUnauthorized) {
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		} else {
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get recent sets for exercise", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, sets); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: GetExerciseMetricsHistory
// GetExerciseMetricsHistory godoc
// @Summary Get exercise metrics history
// @Description Get the complete time-series of per-workout session metrics for an exercise.
// @Param timezone query string false "IANA timezone for explicit instant workouts"
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Exercise ID"
// @Success 200 {object} exercise.ExerciseMetricsHistoryResponse
// @Failure 400 {object} response.ErrorResponse "Bad Request"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 404 {object} response.ErrorResponse "Not Found - Exercise not found or doesn't belong to user"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises/{id}/metrics-history [get]
func (h *ExerciseHandler) GetExerciseMetricsHistory(w http.ResponseWriter, r *http.Request) {
	exerciseID, ok := h.decodeExerciseID(w, r)
	if !ok {
		return
	}

	zone := r.URL.Query().Get("timezone")
	ctx, valid := request.WithTimezone(r.Context(), zone)
	if !valid || (r.URL.Query().Has("timezone") && zone == "") {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "timezone must be an explicit IANA timezone", nil)
		return
	}
	history, err := h.exerciseService.GetExerciseMetricsHistory(ctx, exerciseID)
	if err != nil {
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound

		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to get exercise metrics history", err)
		}
		return
	}

	if err := response.JSON(w, http.StatusOK, history); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
		return
	}
}

// MARK: UpdateExerciseName
// UpdateExerciseName godoc
// @Summary Update an exercise name
// @Description Update the name of an exercise by ID (must belong to authenticated user)
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Exercise ID"
// @Param body body UpdateExerciseNameRequest true "Exercise name update request"
// @Success 204 "No Content - Exercise name updated successfully"
// @Failure 400 {object} response.ErrorResponse "Bad Request - Invalid exercise ID or validation error"
// @Failure 401 {object} response.ErrorResponse "Unauthorized - Invalid token"
// @Failure 404 {object} response.ErrorResponse "Not Found - Exercise not found or doesn't belong to user"
// @Failure 409 {object} response.ErrorResponse "Conflict - Exercise name already exists"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises/{id} [patch]
func (h *ExerciseHandler) UpdateExerciseName(w http.ResponseWriter, r *http.Request) {
	exerciseID, ok := h.decodeExerciseID(w, r)
	if !ok {
		return
	}

	var req UpdateExerciseNameRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		response.InvalidRequestJSON(w, r, h.logger, "failed to decode request body", err)
		return
	}

	if err := h.validator.Struct(req); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "validation failed", err)
		return
	}

	if err := h.exerciseService.UpdateExerciseName(r.Context(), exerciseID, req.Name); err != nil {
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound

		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		case errors.Is(err, errNameTaken), db.IsUniqueConstraintError(err):
			response.ErrorJSON(w, r, h.logger, http.StatusConflict, "exercise name already exists", nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to update exercise name", err)
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// MARK: DeleteExercise
// DeleteExercise godoc
// @Summary Delete an exercise
// @Description Delete a specific exercise and all its associated sets. Only the owner of the exercise can delete it.
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Exercise ID"
// @Success 204 "No Content - Exercise deleted successfully"
// @Failure 400 {object} response.ErrorResponse "Bad Request - Invalid exercise ID"
// @Failure 401 {object} response.ErrorResponse "Unauthorized - Invalid token"
// @Failure 404 {object} response.ErrorResponse "Not Found - Exercise not found or doesn't belong to user"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /exercises/{id} [delete]
func (h *ExerciseHandler) DeleteExercise(w http.ResponseWriter, r *http.Request) {
	exerciseID, ok := h.decodeExerciseID(w, r)
	if !ok {
		return
	}

	if err := h.exerciseService.DeleteExercise(r.Context(), exerciseID); err != nil {
		var errUnauthorized *apperrors.Unauthorized
		var errNotFound *apperrors.NotFound

		switch {
		case errors.As(err, &errUnauthorized):
			response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, errUnauthorized.Error(), nil)
		case errors.As(err, &errNotFound):
			response.ErrorJSON(w, r, h.logger, http.StatusNotFound, errNotFound.Error(), nil)
		default:
			response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to delete exercise", err)
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}
