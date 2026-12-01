package workout

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func TestUpdateWorkoutDateIntentPresenceHTTP(t *testing.T) {
	for _, tc := range []struct {
		name, intent string
		present      bool
		kind         string
	}{
		{"absent", "", false, ""},
		{"null", `,"dateIntent":null`, true, ""},
		{"instant", `,"dateIntent":{"kind":"instant"}`, true, "instant"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &MockWorkoutRepository{}
			repo.On("GetWorkout", mock.Anything, int32(1), "owner").Return(db.Workout{}, nil).Once()
			repo.On("UpdateWorkout", mock.Anything, int32(1), mock.MatchedBy(func(r *ReformattedRequest) bool {
				if r.Workout.DateIntentPresent != tc.present {
					return false
				}
				if tc.kind == "" {
					return r.Workout.DateIntent == nil
				}
				return r.Workout.DateIntent != nil && r.Workout.DateIntent.Kind == tc.kind
			}), "owner").Return(nil).Once()
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			handler := NewHandler(logger, validator.New(), NewService(logger, repo))
			body := `{"date":"2026-03-08T05:00:00Z","exercises":[{"name":"Squat","sets":[{"reps":1,"setType":"working"}]}]` + tc.intent + `}`
			req := httptest.NewRequest(http.MethodPut, "/api/workouts/1", bytes.NewBufferString(body))
			req.SetPathValue("id", "1")
			req = req.WithContext(user.WithContext(context.Background(), "owner"))
			out := httptest.NewRecorder()
			handler.UpdateWorkout(out, req)
			require.Equal(t, http.StatusNoContent, out.Code, out.Body.String())
			repo.AssertExpectations(t)
		})
	}
}

func TestUpdateWorkoutDateRequiredWithDateIntentHTTP(t *testing.T) {
	repo := &MockWorkoutRepository{}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := NewHandler(logger, validator.New(), NewService(logger, repo))
	body := `{"dateIntent":{"kind":"instant"},"exercises":[{"name":"Squat","sets":[{"reps":1,"setType":"working"}]}]}`
	req := httptest.NewRequest(http.MethodPut, "/api/workouts/1", bytes.NewBufferString(body))
	req.SetPathValue("id", "1")
	req = req.WithContext(user.WithContext(context.Background(), "owner"))
	out := httptest.NewRecorder()
	handler.UpdateWorkout(out, req)
	require.Equal(t, http.StatusBadRequest, out.Code, out.Body.String())
	repo.AssertNotCalled(t, "UpdateWorkout", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
}

func TestCreateWorkoutDateIntentHTTP(t *testing.T) {
	for _, tc := range []struct {
		name, intent string
		want         int
	}{
		{"calendar", `,"dateIntent":{"kind":"calendar","date":"2026-03-08"}`, http.StatusOK},
		{"instant", `,"dateIntent":{"kind":"instant"}`, http.StatusOK},
		{"legacy null", `,"dateIntent":null`, http.StatusOK},
		{"invalid calendar", `,"dateIntent":{"kind":"calendar","date":"2026-02-30"}`, http.StatusBadRequest},
		{"instant with date", `,"dateIntent":{"kind":"instant","date":"2026-03-08"}`, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &MockWorkoutRepository{}
			if tc.want == http.StatusOK {
				repo.On("SaveWorkoutWithID", mock.Anything, mock.Anything, "owner").Return(int32(1), nil).Once()
			}
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			handler := NewHandler(logger, validator.New(), NewService(logger, repo))
			body := `{"date":"2026-03-08T05:00:00Z","exercises":[{"name":"Squat","sets":[{"reps":1,"setType":"working"}]}]` + tc.intent + `}`
			req := httptest.NewRequest(http.MethodPost, "/api/workouts", bytes.NewBufferString(body))
			req = req.WithContext(user.WithContext(context.Background(), "owner"))
			out := httptest.NewRecorder()
			handler.CreateWorkout(out, req)
			require.Equal(t, tc.want, out.Code, out.Body.String())
			repo.AssertExpectations(t)
		})
	}
}
