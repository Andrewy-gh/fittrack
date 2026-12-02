package aichat

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

type mockChatService struct {
	mock.Mock
}

func (m *mockChatService) DraftLoggedWeights(ctx context.Context, names []string, planned time.Time) ([]DraftLoggedWeight, error) {
	args := m.Called(ctx, names, planned)
	weights, _ := args.Get(0).([]DraftLoggedWeight)
	return weights, args.Error(1)
}

func (m *mockChatService) SaveEditedWorkoutDraft(ctx context.Context, conversationID int32, input SaveEditedWorkoutDraftInput) (*SaveLatestWorkoutDraftResponse, error) {
	args := m.Called(ctx, conversationID, input)
	result, _ := args.Get(0).(*SaveLatestWorkoutDraftResponse)
	return result, args.Error(1)
}

type streamResponseRecorder struct {
	*httptest.ResponseRecorder
}

type failingStreamResponseRecorder struct {
	*streamResponseRecorder
	failWrites bool
}

func newStreamResponseRecorder() *streamResponseRecorder {
	return &streamResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
}

func newFailingStreamResponseRecorder() *failingStreamResponseRecorder {
	return &failingStreamResponseRecorder{streamResponseRecorder: newStreamResponseRecorder(), failWrites: true}
}

func (r *streamResponseRecorder) SetWriteDeadline(time.Time) error {
	return nil
}

func (r *failingStreamResponseRecorder) Write(p []byte) (int, error) {
	if r.failWrites {
		return 0, errors.New("broken pipe")
	}
	return r.streamResponseRecorder.Write(p)
}

func (m *mockChatService) CurrentUserHasFeatureAccess(ctx context.Context) (bool, error) {
	args := m.Called(ctx)
	return args.Bool(0), args.Error(1)
}

func (m *mockChatService) CreateConversation(ctx context.Context) (*Conversation, error) {
	args := m.Called(ctx)
	conversation, _ := args.Get(0).(*Conversation)
	return conversation, args.Error(1)
}

func (m *mockChatService) ListConversations(ctx context.Context) ([]ConversationSummary, error) {
	args := m.Called(ctx)
	conversations, _ := args.Get(0).([]ConversationSummary)
	return conversations, args.Error(1)
}

func (m *mockChatService) GetConversation(ctx context.Context, conversationID int32) (*ConversationDetail, error) {
	args := m.Called(ctx, conversationID)
	detail, _ := args.Get(0).(*ConversationDetail)
	return detail, args.Error(1)
}

func (m *mockChatService) DeleteConversation(ctx context.Context, conversationID int32) error {
	args := m.Called(ctx, conversationID)
	return args.Error(0)
}

func (m *mockChatService) DeleteAllConversations(ctx context.Context) (*DeleteAllConversationsResult, error) {
	args := m.Called(ctx)
	result, _ := args.Get(0).(*DeleteAllConversationsResult)
	return result, args.Error(1)
}

func (m *mockChatService) SaveLatestWorkoutDraft(ctx context.Context, conversationID int32, expectedRunID *int32) (*SaveLatestWorkoutDraftResponse, error) {
	args := m.Called(ctx, conversationID, expectedRunID)
	resp, _ := args.Get(0).(*SaveLatestWorkoutDraftResponse)
	return resp, args.Error(1)
}

func (m *mockChatService) RequestMessageRecovery(ctx context.Context, conversationID int32, reason string) (*RecoverMessageResponse, error) {
	args := m.Called(ctx, conversationID, reason)
	resp, _ := args.Get(0).(*RecoverMessageResponse)
	return resp, args.Error(1)
}

func (m *mockChatService) PrepareMessageStream(ctx context.Context, conversationID int32, prompt string, requestID string) (*PreparedMessageStream, error) {
	args := m.Called(ctx, conversationID, prompt, requestID)
	prepared, _ := args.Get(0).(*PreparedMessageStream)
	return prepared, args.Error(1)
}

func (m *mockChatService) StartMessageGeneration(ctx context.Context, prepared *PreparedMessageStream) error {
	args := m.Called(ctx, prepared)
	return args.Error(0)
}

func (m *mockChatService) StopRun(ctx context.Context, conversationID, runID int32) (*StopRunResponse, error) {
	args := m.Called(ctx, conversationID, runID)
	result, _ := args.Get(0).(*StopRunResponse)
	return result, args.Error(1)
}

func (m *mockChatService) PrepareResumeMessageStream(ctx context.Context, conversationID int32, runID int32, afterSequence int32) (*PreparedResumeStream, error) {
	args := m.Called(ctx, conversationID, runID, afterSequence)
	prepared, _ := args.Get(0).(*PreparedResumeStream)
	return prepared, args.Error(1)
}

func (m *mockChatService) StreamMessage(ctx context.Context, prepared *PreparedMessageStream, onChunk func(StreamChunk) error) (*StreamDone, error) {
	args := m.Called(ctx, prepared, onChunk)
	if args.Error(1) == nil {
		_ = onChunk(StreamChunk{Delta: "hello ", Sequence: 1})
		_ = onChunk(StreamChunk{Delta: "world", Sequence: 2})
	}
	done, _ := args.Get(0).(*StreamDone)
	return done, args.Error(1)
}

func (m *mockChatService) ResumeMessageStream(ctx context.Context, prepared *PreparedResumeStream, onChunk func(StreamChunk) error) (*StreamDone, error) {
	args := m.Called(ctx, prepared, onChunk)
	if args.Error(1) == nil {
		_ = onChunk(StreamChunk{Delta: "replayed ", Sequence: 3})
		_ = onChunk(StreamChunk{Delta: "world", Sequence: 4})
	}
	done, _ := args.Get(0).(*StreamDone)
	return done, args.Error(1)
}

func (m *mockChatService) AbortPreparedMessageStream(ctx context.Context, prepared *PreparedMessageStream, failure error) error {
	args := m.Called(ctx, prepared, failure)
	return args.Error(0)
}

func TestHandlerCreateConversation(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	service := new(mockChatService)
	handler := NewHandler(logger, service)
	now := time.Date(2026, 3, 26, 17, 0, 0, 0, time.UTC)
	service.On("CreateConversation", mock.Anything).Return(&Conversation{
		ID:        41,
		CreatedAt: now,
		UpdatedAt: now,
	}, nil).Once()

	req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations", nil)
	rr := httptest.NewRecorder()

	handler.CreateConversation(rr, req)

	require.Equal(t, http.StatusCreated, rr.Code)
	var conversation Conversation
	require.NoError(t, json.NewDecoder(rr.Body).Decode(&conversation))
	assert.Equal(t, int32(41), conversation.ID)
	service.AssertExpectations(t)
}

func TestHandlerListConversations(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	service := new(mockChatService)
	handler := NewHandler(logger, service)
	now := time.Date(2026, 3, 26, 17, 0, 0, 0, time.UTC)
	lastMessageAt := now.Add(5 * time.Minute)
	title := "Heavy squat ideas"
	service.On("ListConversations", mock.Anything).Return([]ConversationSummary{
		{
			ID:            41,
			Title:         &title,
			CreatedAt:     now,
			UpdatedAt:     now,
			LastMessageAt: &lastMessageAt,
		},
	}, nil).Once()

	req := httptest.NewRequest(http.MethodGet, "/api/ai/conversations", nil)
	rr := httptest.NewRecorder()

	handler.ListConversations(rr, req)

	require.Equal(t, http.StatusOK, rr.Code)
	assert.Contains(t, rr.Body.String(), `"id":41`)
	assert.Contains(t, rr.Body.String(), `"title":"Heavy squat ideas"`)
	assert.Contains(t, rr.Body.String(), `"last_message_at":"2026-03-26T17:05:00Z"`)
	assert.NotContains(t, rr.Body.String(), `"messages"`)
	assert.NotContains(t, rr.Body.String(), `"latest_workout_draft"`)
	service.AssertExpectations(t)
}

func TestHandlerGetConversation(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("returns conversation detail", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		now := time.Date(2026, 3, 26, 17, 5, 0, 0, time.UTC)
		workoutFocus := "pull"
		service.On("GetConversation", mock.Anything, int32(41)).Return(&ConversationDetail{
			Conversation: &Conversation{
				ID: 41,
				LatestWorkoutDraft: &workout.CreateWorkoutRequest{
					Date:         "2026-04-21T12:00:00Z",
					WorkoutFocus: &workoutFocus,
					Exercises: []workout.ExerciseInput{
						{
							Name: "Chest Supported Row",
							Sets: []workout.SetInput{
								{Reps: 10, SetType: "working"},
							},
						},
					},
				},
				CreatedAt: now,
				UpdatedAt: now,
			},
			Messages: []ChatMessage{
				{
					ID:             1,
					ConversationID: 41,
					Role:           roleUser,
					Content:        "hello",
					Status:         statusCompleted,
					CreatedAt:      now,
					UpdatedAt:      now,
				},
			},
		}, nil).Once()

		req := httptest.NewRequest(http.MethodGet, "/api/ai/conversations/41", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.GetConversation(rr, req)

		require.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Body.String(), `"conversation"`)
		assert.Contains(t, rr.Body.String(), `"messages"`)
		assert.Contains(t, rr.Body.String(), `"latest_workout_draft":{"date":"2026-04-21T12:00:00Z"`)
		service.AssertExpectations(t)
	})

	t.Run("maps not found", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("GetConversation", mock.Anything, int32(41)).Return((*ConversationDetail)(nil), apperrors.NewNotFound("ai conversation", "41")).Once()

		req := httptest.NewRequest(http.MethodGet, "/api/ai/conversations/41", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.GetConversation(rr, req)

		require.Equal(t, http.StatusNotFound, rr.Code)
		assert.Contains(t, rr.Body.String(), "ai conversation with id 41 not found")
		service.AssertExpectations(t)
	})
}

func TestHandlerDeleteConversation(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("returns no content", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("DeleteConversation", mock.Anything, int32(41)).Return(nil).Once()
		req := httptest.NewRequest(http.MethodDelete, "/api/ai/conversations/41", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.DeleteConversation(rr, req)

		require.Equal(t, http.StatusNoContent, rr.Code)
		assert.Empty(t, rr.Body.String())
		service.AssertExpectations(t)
	})

	t.Run("rejects an invalid id", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		req := httptest.NewRequest(http.MethodDelete, "/api/ai/conversations/nope", nil)
		req.SetPathValue("id", "nope")
		rr := httptest.NewRecorder()

		handler.DeleteConversation(rr, req)

		require.Equal(t, http.StatusBadRequest, rr.Code)
		service.AssertNotCalled(t, "DeleteConversation", mock.Anything, mock.Anything)
	})

	t.Run("maps an active run to conflict", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("DeleteConversation", mock.Anything, int32(41)).Return(ErrConversationBusy).Once()
		req := httptest.NewRequest(http.MethodDelete, "/api/ai/conversations/41", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.DeleteConversation(rr, req)

		require.Equal(t, http.StatusConflict, rr.Code)
		assert.Contains(t, rr.Body.String(), "active run")
	})
}

func TestHandlerDeleteAllConversations(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("returns no content for an empty or populated owner scope", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("DeleteAllConversations", mock.Anything).Return(&DeleteAllConversationsResult{}, nil).Once()
		req := httptest.NewRequest(http.MethodDelete, "/api/ai/conversations", nil)
		rr := httptest.NewRecorder()

		handler.DeleteAllConversations(rr, req)

		require.Equal(t, http.StatusNoContent, rr.Code)
		assert.Empty(t, rr.Body.String())
		service.AssertExpectations(t)
	})

	t.Run("maps a run quiescence timeout to conflict", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("DeleteAllConversations", mock.Anything).Return((*DeleteAllConversationsResult)(nil), ErrConversationBusy).Once()
		req := httptest.NewRequest(http.MethodDelete, "/api/ai/conversations", nil)
		rr := httptest.NewRecorder()

		handler.DeleteAllConversations(rr, req)

		require.Equal(t, http.StatusConflict, rr.Code)
	})
}

func TestHandlerSaveLatestWorkoutDraft(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("returns the saved conversation state", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		savedWorkoutID := int32(88)
		savedAt := time.Date(2026, 4, 21, 17, 30, 0, 0, time.UTC)
		service.On("SaveLatestWorkoutDraft", mock.Anything, int32(41), (*int32)(nil)).Return(&SaveLatestWorkoutDraftResponse{
			WorkoutID: savedWorkoutID,
			Conversation: &Conversation{
				ID: 41,
				LatestWorkoutDraftStatus: &LatestWorkoutDraftStatus{
					IsSaved:        true,
					SavedWorkoutID: &savedWorkoutID,
					SavedAt:        &savedAt,
				},
				CreatedAt: savedAt,
				UpdatedAt: savedAt,
			},
		}, nil).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/latest-workout-draft/save", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.SaveLatestWorkoutDraft(rr, req)

		require.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Body.String(), `"workout_id":88`)
		assert.Contains(t, rr.Body.String(), `"latest_workout_draft_status":{"is_saved":true`)
		service.AssertExpectations(t)
	})

	t.Run("maps unrepresentable draft to 400", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("SaveLatestWorkoutDraft", mock.Anything, int32(41), (*int32)(nil)).Return((*SaveLatestWorkoutDraftResponse)(nil), fmt.Errorf("save: %w", workout.ErrInvalidSetNumeric)).Once()
		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/latest-workout-draft/save", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()
		handler.SaveLatestWorkoutDraft(rr, req)
		require.Equal(t, http.StatusBadRequest, rr.Code)
	})

	t.Run("maps missing draft to 409", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("SaveLatestWorkoutDraft", mock.Anything, int32(41), (*int32)(nil)).Return((*SaveLatestWorkoutDraftResponse)(nil), ErrLatestWorkoutDraftUnavailable).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/latest-workout-draft/save", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.SaveLatestWorkoutDraft(rr, req)

		require.Equal(t, http.StatusConflict, rr.Code)
		assert.Contains(t, rr.Body.String(), "ai chat conversation does not have a latest workout draft to save")
		service.AssertExpectations(t)
	})
}

func TestHandlerLogEditedWorkoutRejectsOversizedTrailingWhitespace(t *testing.T) {
	handler := NewHandler(slog.New(slog.NewTextHandler(io.Discard, nil)), new(mockChatService))
	body := `{"sourceRunId":9,"workout":{"date":"2026-04-22T12:00:00Z","exercises":[{"name":"Barbell Curl","sets":[{"reps":8,"setType":"working"}]}]}}`
	req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/latest-workout-draft/log", strings.NewReader(body+strings.Repeat(" ", maxChatBodyBytes)))
	req.SetPathValue("id", "41")
	res := httptest.NewRecorder()

	handler.SaveEditedWorkoutDraft(res, req)

	require.Equal(t, http.StatusRequestEntityTooLarge, res.Code)
}

func TestHandlerRecordTelemetry(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("accepts a valid stream telemetry event", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		aiChatClientOutcomesTotal.Reset()
		service.On("CurrentUserHasFeatureAccess", mock.Anything).Return(true, nil).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/chat/telemetry", strings.NewReader(`{"category":"stream","outcome":"transport_ended_pre_terminal","stage":"pre_start"}`))
		rr := httptest.NewRecorder()

		handler.RecordTelemetry(rr, req)

		require.Equal(t, http.StatusAccepted, rr.Code)
		assert.Equal(t, float64(1), testutil.ToFloat64(aiChatClientOutcomesTotal.WithLabelValues(
			telemetryCategoryStream,
			telemetryOutcomeTransportEndedPreTerminal,
			telemetryStreamStagePreStart,
			telemetryCohortBeta,
		)))
		service.AssertExpectations(t)
	})

	t.Run("normalizes padded telemetry labels before recording", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		aiChatClientOutcomesTotal.Reset()
		service.On("CurrentUserHasFeatureAccess", mock.Anything).Return(true, nil).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/chat/telemetry", strings.NewReader(`{"category":" stream ","outcome":" transport_ended_pre_terminal ","stage":" pre_start "}`))
		rr := httptest.NewRecorder()

		handler.RecordTelemetry(rr, req)

		require.Equal(t, http.StatusAccepted, rr.Code)
		assert.Equal(t, float64(1), testutil.ToFloat64(aiChatClientOutcomesTotal.WithLabelValues(
			telemetryCategoryStream,
			telemetryOutcomeTransportEndedPreTerminal,
			telemetryStreamStagePreStart,
			telemetryCohortBeta,
		)))
		assert.Equal(t, float64(0), testutil.ToFloat64(aiChatClientOutcomesTotal.WithLabelValues(
			" stream ",
			" transport_ended_pre_terminal ",
			" pre_start ",
			telemetryCohortBeta,
		)))
		service.AssertExpectations(t)
	})

	t.Run("logs malformed request bodies as validation", func(t *testing.T) {
		for _, tc := range []struct{ name, body string }{
			{"empty", ""},
			{"truncated", `{"category":`},
			{"unknown field", `{"extra":true}`},
		} {
			t.Run(tc.name, func(t *testing.T) {
				var logs bytes.Buffer
				handler := NewHandler(slog.New(slog.NewJSONHandler(&logs, nil)), nil)
				req := httptest.NewRequest(http.MethodPost, "/api/ai/chat/telemetry", strings.NewReader(tc.body))
				req = req.WithContext(request.WithRequestID(req.Context(), "telemetry-decode"))
				rr := httptest.NewRecorder()
				handler.RecordTelemetry(rr, req)
				require.Equal(t, http.StatusBadRequest, rr.Code)
				require.JSONEq(t, `{"message":"failed to decode request body","request_id":"telemetry-decode"}`, rr.Body.String())

				var entry map[string]any
				require.NoError(t, json.Unmarshal(logs.Bytes(), &entry))
				require.Equal(t, "error response", entry["msg"])
				require.Equal(t, "validation", entry["error_category"])
				require.Equal(t, "failed to decode request body", entry["response_message"])
				require.Equal(t, "telemetry-decode", entry["request_id"])
			})
		}
	})

	t.Run("rejects invalid telemetry outcomes", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)

		req := httptest.NewRequest(http.MethodPost, "/api/ai/chat/telemetry", strings.NewReader(`{"category":"stream","outcome":"nope","stage":"pre_start"}`))
		rr := httptest.NewRecorder()

		handler.RecordTelemetry(rr, req)

		require.Equal(t, http.StatusBadRequest, rr.Code)
		assert.Contains(t, rr.Body.String(), "invalid ai chat telemetry event")
		service.AssertNotCalled(t, "CurrentUserHasFeatureAccess", mock.Anything)
	})
}

func TestHandlerStreamMessage(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	for _, tc := range []struct {
		name string
		body string
	}{
		{name: "rejects blank prompt before opening stream", body: `{"prompt":"   "}`},
		{name: "rejects malformed JSON before opening stream", body: `{"prompt":`},
		{name: "rejects null timezone", body: `{"prompt":"hello","timezone":null}`},
		{name: "rejects filesystem timezone", body: `{"prompt":"hello","timezone":"America/./New_York"}`},
		{name: "rejects local timezone", body: `{"prompt":"hello","timezone":"Local"}`},
		{name: "rejects invalid timezone", body: `{"prompt":"hello","timezone":"Invalid/Zone"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			service := new(mockChatService)
			handler := NewHandler(logger, service)
			req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(tc.body))
			req.SetPathValue("id", "41")
			rr := newStreamResponseRecorder()

			handler.StreamMessage(rr, req)

			require.Equal(t, http.StatusBadRequest, rr.Code)
			assert.Equal(t, "application/json", rr.Header().Get("Content-Type"))
			assert.NotContains(t, rr.Body.String(), "event: start")
			service.AssertExpectations(t)
		})
	}

	t.Run("returns json error before opening stream when preflight fails", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("PrepareMessageStream", mock.Anything, int32(41), "prove streaming", "req-123").Return((*PreparedMessageStream)(nil), ErrRuntimeUnavailable).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(`{"prompt":"prove streaming"}`))
		req = req.WithContext(request.WithRequestID(req.Context(), "req-123"))
		req.SetPathValue("id", "41")
		rr := newStreamResponseRecorder()

		handler.StreamMessage(rr, req)

		require.Equal(t, http.StatusServiceUnavailable, rr.Code)
		assert.Equal(t, "application/json", rr.Header().Get("Content-Type"))
		assert.NotContains(t, rr.Body.String(), "event: start")
		service.AssertNotCalled(t, "StreamMessage", mock.Anything, mock.Anything, mock.Anything)
		service.AssertExpectations(t)
	})

	t.Run("passes request timezone to admission", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("PrepareMessageStream", mock.MatchedBy(func(ctx context.Context) bool {
			return runDate(ctx, time.Now()).Location().String() == "America/New_York"
		}), int32(41), "hello", "").Return((*PreparedMessageStream)(nil), ErrRuntimeUnavailable).Once()
		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(`{"prompt":"hello","timezone":"America/New_York"}`))
		req.SetPathValue("id", "41")
		rr := newStreamResponseRecorder()
		handler.StreamMessage(rr, req)
		require.Equal(t, http.StatusServiceUnavailable, rr.Code)
		service.AssertExpectations(t)
	})

	t.Run("writes SSE frames with start delta done sequence", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		prepared := preparedStreamFixture()
		service.On("PrepareMessageStream", mock.Anything, int32(41), "prove streaming", "req-123").Return(prepared, nil).Once()
		service.On("StartMessageGeneration", mock.Anything, prepared).Return(nil).Once()
		service.On("ResumeMessageStream", mock.Anything, mock.AnythingOfType("*aichat.PreparedResumeStream"), mock.Anything).Return(&StreamDone{
			ConversationID: 41,
			RunID:          51,
			MessageID:      61,
			Model:          defaultModelName,
			Text:           "hello world",
		}, nil).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(`{"prompt":"prove streaming"}`))
		req = req.WithContext(request.WithRequestID(req.Context(), "req-123"))
		req.SetPathValue("id", "41")
		rr := newStreamResponseRecorder()

		handler.StreamMessage(rr, req)

		require.Equal(t, http.StatusOK, rr.Code)
		assert.Equal(t, "text/event-stream", rr.Header().Get("Content-Type"))
		body := rr.Body.String()
		assert.Contains(t, body, "event: start")
		assert.Contains(t, body, `"request_id":"req-123"`)
		assert.Contains(t, body, `"conversation_id":41`)
		assert.Contains(t, body, `"run_id":51`)
		assert.Contains(t, body, `"message_id":61`)
		assert.Contains(t, body, "event: delta")
		assert.Contains(t, body, `"delta":"replayed "`)
		assert.Contains(t, body, "event: done")
		assert.Contains(t, body, `"text":"hello world"`)
		service.AssertExpectations(t)
	})

	t.Run("includes workout draft payload on done event", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		prepared := preparedStreamFixture()
		workoutFocus := "pull"
		service.On("PrepareMessageStream", mock.Anything, int32(41), "build workout", "req-123").Return(prepared, nil).Once()
		service.On("StartMessageGeneration", mock.Anything, prepared).Return(nil).Once()
		service.On("ResumeMessageStream", mock.Anything, mock.AnythingOfType("*aichat.PreparedResumeStream"), mock.Anything).Return(&StreamDone{
			ConversationID: 41,
			RunID:          51,
			MessageID:      61,
			Model:          defaultModelName,
			Text:           workoutDraftSummaryMessage,
			WorkoutDraft: &workout.CreateWorkoutRequest{
				Date:         "2026-04-20T12:00:00Z",
				WorkoutFocus: &workoutFocus,
				Exercises: []workout.ExerciseInput{
					{
						Name: "Chest Supported Row",
						Sets: []workout.SetInput{
							{Reps: 10, SetType: "working"},
						},
					},
				},
			},
		}, nil).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(`{"prompt":"build workout"}`))
		req = req.WithContext(request.WithRequestID(req.Context(), "req-123"))
		req.SetPathValue("id", "41")
		rr := newStreamResponseRecorder()

		handler.StreamMessage(rr, req)

		require.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Body.String(), `"workout_draft":{"date":"2026-04-20T12:00:00Z"`)
		assert.Contains(t, rr.Body.String(), `"workoutFocus":"pull"`)
		service.AssertExpectations(t)
	})

	t.Run("writes SSE error event after stream starts", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		prepared := preparedStreamFixture()
		service.On("PrepareMessageStream", mock.Anything, int32(41), "prove streaming", "req-123").Return(prepared, nil).Once()
		service.On("StartMessageGeneration", mock.Anything, prepared).Return(nil).Once()
		service.On("ResumeMessageStream", mock.Anything, mock.AnythingOfType("*aichat.PreparedResumeStream"), mock.Anything).Return((*StreamDone)(nil), errors.New("provider failed")).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(`{"prompt":"prove streaming"}`))
		req = req.WithContext(request.WithRequestID(req.Context(), "req-123"))
		req.SetPathValue("id", "41")
		rr := newStreamResponseRecorder()

		handler.StreamMessage(rr, req)

		require.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Body.String(), "event: start")
		assert.Contains(t, rr.Body.String(), `event: error`)
		assert.Contains(t, rr.Body.String(), `"message":"failed to generate ai chat response"`)
		service.AssertExpectations(t)
	})

	t.Run("aborts prepared run when start event write disconnects", func(t *testing.T) {
		var logs bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&logs, nil))
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		prepared := preparedStreamFixture()
		service.On("PrepareMessageStream", mock.Anything, int32(41), "prove streaming", "req-123").Return(prepared, nil).Once()
		service.On("AbortPreparedMessageStream", mock.Anything, prepared, ErrStreamNotStarted).Return(errors.New("provider cleanup failed with secret api-key-123 and SQLSTATE 23505")).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/stream", strings.NewReader(`{"prompt":"prove streaming"}`))
		req = req.WithContext(request.WithRequestID(req.Context(), "req-123"))
		req.SetPathValue("id", "41")
		rr := newFailingStreamResponseRecorder()

		handler.StreamMessage(rr, req)

		service.AssertNotCalled(t, "StreamMessage", mock.Anything, mock.Anything, mock.Anything)
		logOutput := logs.String()
		assert.Contains(t, logOutput, `"error_category":"service"`)
		assert.Contains(t, logOutput, `"error_category":"stream_write"`)
		assert.Contains(t, logOutput, `"error_present":true`)
		assert.Contains(t, logOutput, `"error_type":"*errors.errorString"`)
		for _, forbidden := range []string{
			"provider cleanup failed",
			"secret api-key-123",
			"broken pipe",
			"SQLSTATE",
			"23505",
		} {
			if strings.Contains(logOutput, forbidden) {
				t.Fatalf("ai chat stream log contains sensitive raw error detail %q: %s", forbidden, logOutput)
			}
		}
		service.AssertExpectations(t)
	})
}

func TestHandlerRecoverMessage(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("queues recovery for an active run", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		service.On("RequestMessageRecovery", mock.Anything, int32(41), recoverReasonStreamReconnect).Return(&RecoverMessageResponse{
			ConversationID: 41,
			RunID:          51,
			Status:         recoverStatusQueued,
		}, nil).Once()

		req := httptest.NewRequest(http.MethodPost, "/api/ai/conversations/41/messages/recover", nil)
		req.SetPathValue("id", "41")
		rr := httptest.NewRecorder()

		handler.RecoverMessage(rr, req)

		require.Equal(t, http.StatusAccepted, rr.Code)
		assert.Contains(t, rr.Body.String(), `"conversation_id":41`)
		assert.Contains(t, rr.Body.String(), `"run_id":51`)
		assert.Contains(t, rr.Body.String(), `"status":"queued"`)
		service.AssertExpectations(t)
	})
}

func TestHandlerResumeMessageStream(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("writes replay and done events", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)
		prepared := &PreparedResumeStream{
			Conversation:     preparedStreamFixture().Conversation,
			AssistantMessage: preparedStreamFixture().AssistantMessage,
			Run:              preparedStreamFixture().Run,
			AfterSequence:    2,
			LastSequence:     2,
		}
		service.On("PrepareResumeMessageStream", mock.Anything, int32(41), int32(51), int32(2)).Return(prepared, nil).Once()
		service.On("ResumeMessageStream", mock.Anything, prepared, mock.Anything).Return(&StreamDone{
			ConversationID: 41,
			RunID:          51,
			MessageID:      61,
			Model:          defaultModelName,
			Text:           "replayed world",
			Sequence:       4,
			WorkoutDraft: &workout.CreateWorkoutRequest{
				Date: "2026-04-20T12:00:00Z",
				Exercises: []workout.ExerciseInput{
					{
						Name: "Goblet Squat",
						Sets: []workout.SetInput{
							{Reps: 10, SetType: "working"},
						},
					},
				},
			},
		}, nil).Once()

		req := httptest.NewRequest(http.MethodGet, "/api/ai/conversations/41/messages/stream/resume?runId=51&afterSequence=2", nil)
		req = req.WithContext(request.WithRequestID(req.Context(), "req-456"))
		req.SetPathValue("id", "41")
		rr := newStreamResponseRecorder()

		handler.ResumeMessageStream(rr, req)

		require.Equal(t, http.StatusOK, rr.Code)
		body := rr.Body.String()
		assert.Contains(t, body, "event: start")
		assert.Contains(t, body, `"sequence":2`)
		assert.Contains(t, body, "event: delta")
		assert.Contains(t, body, `"delta":"replayed "`)
		assert.Contains(t, body, `"sequence":3`)
		assert.Contains(t, body, "event: done")
		assert.Contains(t, body, `"text":"replayed world"`)
		assert.Contains(t, body, `"sequence":4`)
		assert.Contains(t, body, `"workout_draft":{"date":"2026-04-20T12:00:00Z"`)
		service.AssertExpectations(t)
	})

	t.Run("returns validation errors before opening the stream", func(t *testing.T) {
		service := new(mockChatService)
		handler := NewHandler(logger, service)

		mux := http.NewServeMux()
		mux.HandleFunc("GET /api/ai/conversations/{id}/messages/stream/resume", handler.ResumeMessageStream)
		for _, tc := range []struct{ path, message string }{
			{"41/messages/stream/resume?afterSequence=2", "runId is required"},
			{"41/messages/stream/resume?runId=invalid", "runId must be a positive integer"},
			{"41/messages/stream/resume?runId=token-probe", "runId must be a positive integer"},
			{"41/messages/stream/resume?runId=51&afterSequence=connection-probe", "afterSequence must be a non-negative integer"},
			{"adjustable-probe/messages/stream/resume?runId=51", "conversation id must be a positive integer"},
		} {
			t.Run(tc.path, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodGet, "/api/ai/conversations/"+tc.path, nil)
				rr := httptest.NewRecorder()
				mux.ServeHTTP(rr, req)
				require.Equal(t, http.StatusBadRequest, rr.Code)
				require.Equal(t, "application/json", rr.Header().Get("Content-Type"))
				require.JSONEq(t, `{"message":"`+tc.message+`"}`, rr.Body.String())
			})
		}
		service.AssertNotCalled(t, "PrepareResumeMessageStream", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	})
}

func preparedStreamFixture() *PreparedMessageStream {
	now := time.Date(2026, 3, 26, 17, 10, 0, 0, time.UTC)
	return &PreparedMessageStream{
		Conversation: &Conversation{
			ID:        41,
			UserID:    "user-123",
			CreatedAt: now,
			UpdatedAt: now,
		},
		UserMessage: &ChatMessage{
			ID:             60,
			ConversationID: 41,
			UserID:         "user-123",
			Role:           roleUser,
			Content:        "prove streaming",
			Status:         statusCompleted,
			CreatedAt:      now,
			UpdatedAt:      now,
			CompletedAt:    &now,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Role:           roleAssistant,
			Content:        "",
			Status:         statusStreaming,
			CreatedAt:      now,
			UpdatedAt:      now,
		},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			UserMessageID:      60,
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			CreatedAt:          now,
			UpdatedAt:          now,
			StartedAt:          now,
		},
		Prompt: "prove streaming",
	}
}
