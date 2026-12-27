package exercise

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"

	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/exercisecatalog"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/jackc/pgx/v5"
)

// Muscles is a user's own choice for one exercise. A muscle has one role at most.
type Muscles struct {
	Primary   []string `json:"primary" validate:"required" enums:"chest,shoulders,traps,lats,middle back,lower back,biceps,triceps,forearms,abdominals,glutes,quadriceps,hamstrings,calves,adductors,abductors"`
	Secondary []string `json:"secondary" validate:"required" enums:"chest,shoulders,traps,lats,middle back,lower back,biceps,triceps,forearms,abdominals,glutes,quadriceps,hamstrings,calves,adductors,abductors"`
}

var errInvalidMuscles = errors.New("choose at least one primary muscle, and give each known muscle one role")

func (m Muscles) valid() bool {
	seen := map[string]bool{}
	for _, muscle := range slices.Concat(m.Primary, m.Secondary) {
		if seen[muscle] || !slices.Contains(exercisecatalog.Muscles, muscle) {
			return false
		}
		seen[muscle] = true
	}
	return len(m.Primary) > 0
}

// UpdateMuscles saves the user's own muscles, or removes them when both lists are empty.
func (es *ExerciseService) UpdateMuscles(ctx context.Context, id int32, muscles Muscles) error {
	userID, ok := user.Current(ctx)
	if !ok {
		return &apperrors.Unauthorized{Resource: "exercise"}
	}
	var choice *Muscles
	if len(muscles.Primary)+len(muscles.Secondary) > 0 {
		if !muscles.valid() {
			return errInvalidMuscles
		}
		choice = &muscles
	}
	err := es.repo.UpdateExerciseMuscles(ctx, id, userID, choice)
	if errors.Is(err, pgx.ErrNoRows) {
		return &apperrors.NotFound{Resource: "exercise", ID: fmt.Sprint(id)}
	}
	return err
}

// UpdateMuscles godoc
// @Summary Choose the muscles an exercise works, or remove that choice
// @Description The choice replaces the catalog entry's muscles for this exercise. Two empty lists remove it. The catalog link, name and history are preserved.
// @Tags exercises
// @Accept json
// @Produce json
// @Security StackAuth
// @Param id path int true "Exercise ID"
// @Param request body exercise.Muscles true "Primary and secondary muscles"
// @Success 204 "Updated"
// @Failure 400 {object} response.ErrorResponse
// @Failure 401 {object} response.ErrorResponse
// @Failure 404 {object} response.ErrorResponse
// @Failure 500 {object} response.ErrorResponse
// @Router /exercises/{id}/muscles [put]
func (h *ExerciseHandler) UpdateMuscles(w http.ResponseWriter, r *http.Request) {
	id, ok := h.decodeExerciseID(w, r)
	if !ok {
		return
	}
	var req Muscles
	if err := decodeStrictJSON(w, r, &req); err != nil || req.Primary == nil || req.Secondary == nil {
		response.InvalidRequestJSON(w, r, h.logger, "primary and secondary are required; use empty lists to remove your choice", err)
		return
	}
	h.finishUpdate(w, r, h.exerciseService.UpdateMuscles(r.Context(), id, req), errInvalidMuscles, "failed to update muscles")
}
