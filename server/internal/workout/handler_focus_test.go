package workout

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

func TestWorkoutHandler_GetNewWorkoutContext(t *testing.T) {
	userID := "test-user-id"
	noteDate := time.Date(2026, 5, 2, 14, 0, 0, 0, time.UTC)

	tests := []struct {
		name          string
		setupMock     func(*MockWorkoutRepository)
		ctx           context.Context
		expectedCode  int
		expectedError string
		assertBody    func(*testing.T, NewWorkoutContextResponse)
	}{
		{
			name: "successful fetch with latest note",
			setupMock: func(m *MockWorkoutRepository) {
				m.On("GetLatestWorkoutNote", mock.Anything, userID).Return(db.GetLatestWorkoutNoteRow{
					WorkoutID:    12,
					DateIntent:   pgtype.Text{String: "calendar", Valid: true},
					CalendarDate: pgtype.Date{Time: noteDate, Valid: true},
					Date:         pgtype.Timestamptz{Time: noteDate, Valid: true},
					Notes:        pgtype.Text{String: "Keep shoulders warm.", Valid: true},
				}, nil)
			},
			ctx:          context.WithValue(context.Background(), user.UserIDKey, userID),
			expectedCode: http.StatusOK,
			assertBody: func(t *testing.T, result NewWorkoutContextResponse) {
				if assert.NotNil(t, result.LatestWorkoutNote) {
					assert.Equal(t, &DateIntent{Kind: "calendar", Date: new(noteDate.Format("2006-01-02"))}, result.LatestWorkoutNote.DateIntent)
					assert.Equal(t, int32(12), result.LatestWorkoutNote.WorkoutID)
					assert.Equal(t, "Keep shoulders warm.", result.LatestWorkoutNote.Note)
				}
			},
		},
		{
			name: "missing note is optional",
			setupMock: func(m *MockWorkoutRepository) {
				m.On("GetLatestWorkoutNote", mock.Anything, userID).Return(db.GetLatestWorkoutNoteRow{}, pgx.ErrNoRows)
			},
			ctx:          user.WithContext(context.Background(), userID),
			expectedCode: http.StatusOK,
			assertBody: func(t *testing.T, result NewWorkoutContextResponse) {
				assert.Nil(t, result.LatestWorkoutNote)
			},
		},
		{
			name: "note failure is reported",
			setupMock: func(m *MockWorkoutRepository) {
				m.On("GetLatestWorkoutNote", mock.Anything, userID).Return(db.GetLatestWorkoutNoteRow{}, errors.New("note unavailable"))
			},
			ctx:           user.WithContext(context.Background(), userID),
			expectedCode:  http.StatusInternalServerError,
			expectedError: "failed to get new workout context",
		},

		{
			name:          "unauthenticated user",
			setupMock:     func(m *MockWorkoutRepository) {},
			ctx:           context.Background(),
			expectedCode:  http.StatusUnauthorized,
			expectedError: "not authorized",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			mockRepo := new(MockWorkoutRepository)
			tt.setupMock(mockRepo)

			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			service := &WorkoutService{
				repo:   mockRepo,
				logger: logger,
			}
			handler := NewHandler(logger, validator.New(), service)

			req := httptest.NewRequest("GET", "/api/workouts/new-workout-context", nil).WithContext(tt.ctx)
			w := httptest.NewRecorder()

			handler.GetNewWorkoutContext(w, req)

			assert.Equal(t, tt.expectedCode, w.Code)

			if tt.assertBody != nil {
				var result NewWorkoutContextResponse
				err := json.Unmarshal(w.Body.Bytes(), &result)
				assert.NoError(t, err)
				tt.assertBody(t, result)
			}

			if tt.expectedError != "" {
				assert.Contains(t, w.Body.String(), tt.expectedError)
			}

			mockRepo.AssertExpectations(t)
		})
	}
}
