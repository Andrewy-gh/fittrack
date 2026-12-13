package aichat

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
	"unicode/utf8"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercisecatalog"
	"github.com/Andrewy-gh/fittrack/server/internal/response"
)

const maxLoggedWeightNames = 100

type DraftLoggedWeightsRequest struct {
	Timezone      timezoneName `json:"timezone,omitempty" swaggertype:"string"`
	Date          string       `json:"date"`
	ExerciseNames []string     `json:"exerciseNames"`
}

type DraftLoggedWeight struct {
	ExerciseID  int32   `json:"exerciseId" validate:"required"`
	Name        string  `json:"name" validate:"required"`
	CatalogID   string  `json:"catalogId" validate:"required"`
	WorkoutDate string  `json:"workoutDate" validate:"required"`
	Reps        int32   `json:"reps" validate:"required"`
	SetType     string  `json:"setType" validate:"required" enums:"warmup,working"`
	Weight      float64 `json:"weight" validate:"required"`
}

func freeWeightCatalogName(entry exercisecatalog.Entry) bool {
	switch entry.Equipment {
	case "barbell", "dumbbell", "kettlebell":
		return true
	default:
		return false
	}
}

func (s *Service) DraftLoggedWeights(ctx context.Context, names []string, planned time.Time) ([]DraftLoggedWeight, error) {
	if err := s.ensureFeatureAccess(ctx); err != nil {
		return nil, err
	}
	userID, err := currentUserID(ctx)
	if err != nil {
		return nil, err
	}
	// Only exact reviewed free-weight names are candidates. A name is not a
	// classification: the owned exercise must also have the matching link.
	allowed := make(map[string]string)
	for _, entry := range exercisecatalog.All() {
		if freeWeightCatalogName(entry) {
			allowed[entry.Name] = entry.ID
		}
	}
	result := []DraftLoggedWeight{}
	eligible := make([]string, 0, len(names))
	for _, name := range names {
		if _, ok := allowed[name]; ok {
			eligible = append(eligible, name)
		}
	}
	today := runDate(ctx, time.Now())
	start := today.AddDate(0, 0, -89)
	end := planned
	plannedDay, todayDay := civilDate(&planned).Time, civilDate(&today).Time
	if plannedDay.After(todayDay) || (plannedDay.Equal(todayDay) && planned.After(today)) {
		end = today
	}
	if len(eligible) == 0 || civilDate(&end).Time.Before(civilDate(&start).Time) {
		return result, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	return s.repo.ListDraftLoggedWeights(ctx, userID, eligible, allowed, start, end)
}

func (r *repository) ListDraftLoggedWeights(ctx context.Context, userID string, names []string, catalog map[string]string, start, end time.Time) ([]DraftLoggedWeight, error) {
	rows, err := r.queries.ListDraftLoggedWeights(ctx, db.ListDraftLoggedWeightsParams{
		ExerciseNames: names,
		UserID:        userID,
		Timezone:      runDate(ctx, time.Now()).Location().String(),
		HistoryStart:  civilDate(&start),
		EndDay:        civilDate(&end),
		EndInstant:    timePtrToPg(&end),
	})
	if err != nil {
		return nil, err
	}
	result := make([]DraftLoggedWeight, 0, len(rows))
	for _, row := range rows {
		if catalog[row.Name] != row.CatalogID || !row.WorkoutDate.Valid ||
			row.Reps < 1 || (row.SetType != "warmup" && row.SetType != "working") {
			continue
		}
		load, err := row.Weight.Float64Value()
		if err != nil || !load.Valid || !(load.Float64 > 0 && load.Float64 <= 999999999.9) {
			continue
		}
		result = append(result, DraftLoggedWeight{
			ExerciseID: row.ExerciseID, Name: row.Name, CatalogID: row.CatalogID, WorkoutDate: row.WorkoutDate.Time.UTC().Format(time.RFC3339),
			Reps: row.Reps, SetType: row.SetType, Weight: load.Float64,
		})
	}
	return result, nil
}

// DraftLoggedWeights godoc
// @Summary Preview comparable logged weights in the workout form
// @Description Returns facts about owned, classified exercises. Does not modify a workout or draft.
// @Tags ai-chat
// @Accept json
// @Produce json
// @Security StackAuth
// @Param request body aichat.DraftLoggedWeightsRequest true "Draft date and exact exercise names"
// @Success 200 {array} aichat.DraftLoggedWeight
// @Failure 400 {object} response.Error
// @Failure 401 {object} response.Error
// @Failure 403 {object} response.Error
// @Failure 413 {object} response.Error
// @Failure 500 {object} response.Error
// @Router /ai/workout-draft/logged-weights [post]
func (h *Handler) DraftLoggedWeights(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	r.Body = http.MaxBytesReader(w, r.Body, maxChatBodyBytes)
	var req DraftLoggedWeightsRequest
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	err := decoder.Decode(&req)
	if err == nil {
		if trailing := decoder.Decode(&struct{}{}); trailing != io.EOF {
			err = trailing
			if err == nil {
				err = errors.New("trailing JSON value")
			}
		}
	}
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			response.ErrorJSON(w, r, h.logger, http.StatusRequestEntityTooLarge, "request is too large", nil)
			return
		}
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "invalid logged weight request", nil)
		return
	}
	planned, err := time.Parse(time.RFC3339, req.Date)
	if err != nil || len(req.ExerciseNames) == 0 || len(req.ExerciseNames) > maxLoggedWeightNames {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "provide a workout date and 1 to 100 exercise names", nil)
		return
	}
	for _, name := range req.ExerciseNames {
		if count := utf8.RuneCountInString(name); count < 1 || count > 256 {
			response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, "invalid exercise name length", nil)
			return
		}
	}
	ctx, err := withRunDate(r.Context(), string(req.Timezone), time.Now())
	if err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusBadRequest, err.Error(), nil)
		return
	}
	result, err := h.service.DraftLoggedWeights(ctx, req.ExerciseNames, planned)
	if err != nil {
		h.writeServiceError(w, r, err, http.StatusInternalServerError, "could not load logged weights")
		return
	}
	if err := response.JSON(w, http.StatusOK, result); err != nil {
		response.ErrorJSON(w, r, h.logger, http.StatusInternalServerError, "failed to write response", err)
	}
}
