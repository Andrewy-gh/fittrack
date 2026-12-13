package aichat

import (
	"errors"
	"net/http"

	"github.com/Andrewy-gh/fittrack/server/internal/recommendation"
	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
)

type SaveEditedWorkoutDraftInput struct {
	// Null identifies a legacy draft without a source run.
	SourceRunID *int32                         `json:"sourceRunId" extensions:"x-nullable"`
	Workout     *workout.CreateWorkoutHTTPBody `json:"workout" validate:"required"`
}

// SaveEditedWorkoutDraft godoc
// @Summary Log a workout from the form and link it back to the chat draft
// @Description Saves the submitted workout for the matching latest chat draft. An already logged draft returns already_logged without applying the new submission. The workout ID is omitted if the workout was deleted.
// @Tags ai-chat
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Conversation ID"
// @Param request body aichat.SaveEditedWorkoutDraftInput true "Source run and workout form values"
// @Success 200 {object} aichat.SaveLatestWorkoutDraftResponse
// @Failure 400 {object} response.Error
// @Failure 401 {object} response.Error
// @Failure 404 {object} response.Error
// @Failure 409 {object} response.Error
// @Failure 413 {object} response.Error
// @Failure 500 {object} response.Error
// @Router /ai/conversations/{id}/latest-workout-draft/log [post]
func (h *Handler) SaveEditedWorkoutDraft(w http.ResponseWriter, r *http.Request) {
	conversationID, ok := h.decodeConversationID(w, r)
	if !ok {
		return
	}
	var input SaveEditedWorkoutDraftInput
	if err := request.DecodeStrictJSON(w, r, &input, maxChatBodyBytes); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			response.ErrorJSON(w, r, h.logger, http.StatusRequestEntityTooLarge, "workout request is too large", nil)
			return
		}
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "invalid workout request", nil)
		return
	}
	if input.Workout == nil || validateWorkoutDraft(&input.Workout.CreateWorkoutRequest) != nil || (input.SourceRunID != nil && *input.SourceRunID <= 0) {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "invalid workout draft input", nil)
		return
	}
	result, err := h.service.SaveEditedWorkoutDraft(r.Context(), conversationID, input)
	if err != nil {
		if errors.Is(err, workout.ErrInvalidDateIntent) || errors.Is(err, workout.ErrInvalidCatalog) || errors.Is(err, recommendation.ErrInvalidContext) {
			response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "invalid workout context", nil)
			return
		}
		h.writeServiceError(w, r, err, http.StatusInternalServerError, "failed to log workout draft")
		return
	}
	if err := response.JSON(w, http.StatusOK, result); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
	}
}
