package workout

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
)

type RenameFocusRequest struct {
	Source        string `json:"source" validate:"required,max=256"`
	Destination   string `json:"destination" validate:"required,max=256"`
	ExpectedCount int64  `json:"expectedCount" validate:"required,gt=0"`
}

// RenameWorkoutFocus godoc
// @Summary Rename an exact focus across the authenticated user's saved workouts
// @Tags workouts
// @Accept json
// @Produce json
// @Security StackAuth
// @Param body body RenameFocusRequest true "Confirmed focus change and matching workout count"
// @Success 204 "Focus changed"
// @Failure 400 {object} response.ErrorResponse "Invalid focus change"
// @Failure 401 {object} response.ErrorResponse "Unauthorized"
// @Failure 409 {object} response.ErrorResponse "Matching count changed"
// @Failure 500 {object} response.ErrorResponse "Internal Server Error"
// @Router /workouts/focus-values/rename [post]
func (h *WorkoutHandler) RenameWorkoutFocus(w http.ResponseWriter, r *http.Request) {
	var req RenameFocusRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		response.InvalidRequestJSON(w, r, h.logger, "invalid focus change", err)
		return
	}
	if h.validator.Struct(req) != nil || strings.TrimSpace(req.Source) == "" ||
		strings.TrimSpace(req.Destination) == "" || req.Source == req.Destination ||
		strings.ContainsRune(req.Source+req.Destination, 0) {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "provide two different focus names and a positive matching count", nil)
		return
	}
	updated, err := h.workoutService.RenameWorkoutFocus(r.Context(), req)
	var unauthorized *apperrors.Unauthorized
	switch {
	case errors.As(err, &unauthorized):
		response.ErrorJSON(w, r, h.logger, http.StatusUnauthorized, unauthorized.Error(), nil)
	case err != nil:
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to rename workout focus", err)
	case updated == 0:
		response.ErrorJSON(w, r, h.logger, http.StatusConflict, "matching workouts changed; review the new count", nil)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (ws *WorkoutService) RenameWorkoutFocus(ctx context.Context, req RenameFocusRequest) (int64, error) {
	userID, ok := user.Current(ctx)
	if !ok {
		return 0, &apperrors.Unauthorized{Resource: "workout"}
	}
	return ws.repo.RenameWorkoutFocus(ctx, userID, req)
}

func (wr *workoutRepository) RenameWorkoutFocus(ctx context.Context, userID string, req RenameFocusRequest) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	// Serialize this user's bulk changes before taking the UPDATE snapshot.
	// Locking just the source rows permits simultaneous A→B and B→A swaps.
	tx, err := wr.conn.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('workout_focus:' || $1::text, 0))", userID); err != nil {
		return 0, err
	}
	changed, err := wr.queries.WithTx(tx).RenameWorkoutFocus(ctx, db.RenameWorkoutFocusParams{
		UserID: userID, Source: req.Source, Destination: req.Destination, ExpectedCount: req.ExpectedCount,
	})
	if err != nil {
		return 0, err
	}
	// UPDATE rechecks rows after concurrent edits. Roll back the entire
	// change if any snapshot match left the source or was deleted.
	if changed != req.ExpectedCount {
		return 0, nil
	}
	return changed, tx.Commit(ctx)
}
