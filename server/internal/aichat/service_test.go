package aichat

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/billing"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	apperrors "github.com/Andrewy-gh/fittrack/server/internal/errors"
	"github.com/Andrewy-gh/fittrack/server/internal/request"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

type mockFeatureAccessService struct {
	mock.Mock
}

func (m *mockFeatureAccessService) HasCurrentUserFeatureAccess(ctx context.Context, featureKey string) (bool, error) {
	args := m.Called(ctx, featureKey)
	return args.Bool(0), args.Error(1)
}

type mockRuntime struct {
	mock.Mock
}

func (m *mockRuntime) ModelName() string {
	args := m.Called()
	return args.String(0)
}

func (m *mockRuntime) GenerationPaused() bool { return false }

func (m *mockRuntime) Available() bool {
	args := m.Called()
	return args.Bool(0)
}

func (m *mockRuntime) StreamChat(ctx context.Context, prompt string, history []RuntimeChatMessage, onChunk func(string) error) (*StreamDone, error) {
	args := m.Called(ctx, prompt, history, onChunk)
	done, _ := args.Get(0).(*StreamDone)
	return done, args.Error(1)
}

type mockRepository struct {
	Repository
	mock.Mock
}

func (m *mockRepository) ListDraftLoggedWeights(ctx context.Context, userID string, names []string, catalog map[string]string, start, end time.Time) ([]DraftLoggedWeight, error) {
	args := m.Called(ctx, userID, names, catalog, start, end)
	weights, _ := args.Get(0).([]DraftLoggedWeight)
	return weights, args.Error(1)
}

func (m *mockRepository) GetConversation(ctx context.Context, conversationID int32, userID string) (*Conversation, error) {
	args := m.Called(ctx, conversationID, userID)
	conversation, _ := args.Get(0).(*Conversation)
	return conversation, args.Error(1)
}

func (m *mockRepository) DeleteAllConversations(ctx context.Context, userID string, stoppedAt time.Time) (*DeleteAllConversationsResult, error) {
	args := m.Called(ctx, userID, stoppedAt)
	result, _ := args.Get(0).(*DeleteAllConversationsResult)
	return result, args.Error(1)
}

func (m *mockRepository) SaveLatestWorkoutDraft(ctx context.Context, request SaveLatestWorkoutDraftRequest) (*SavedLatestWorkoutDraft, error) {
	args := m.Called(ctx, request)
	resp, _ := args.Get(0).(*SavedLatestWorkoutDraft)
	return resp, args.Error(1)
}

func (m *mockRepository) GetActiveRunForConversation(ctx context.Context, conversationID int32, userID string) (*ChatRun, error) {
	args := m.Called(ctx, conversationID, userID)
	run, _ := args.Get(0).(*ChatRun)
	return run, args.Error(1)
}

func (m *mockRepository) LoadPreparedRunForRecovery(ctx context.Context, runID int32, userID string) (*PreparedMessageStream, error) {
	args := m.Called(ctx, runID, userID)
	prepared, _ := args.Get(0).(*PreparedMessageStream)
	return prepared, args.Error(1)
}

func (m *mockRepository) LoadPreparedRunForResume(ctx context.Context, conversationID int32, runID int32, userID string, afterSequence int32) (*PreparedResumeStream, error) {
	args := m.Called(ctx, conversationID, runID, userID, afterSequence)
	prepared, _ := args.Get(0).(*PreparedResumeStream)
	return prepared, args.Error(1)
}

func (m *mockRepository) PollStream(ctx context.Context, conversationID, runID int32, userID string, afterSequence int32) (*ChatRun, []StreamChunk, error) {
	args := m.Called(ctx, conversationID, runID, userID, afterSequence)
	state, _ := args.Get(0).(*ChatRun)
	chunks, _ := args.Get(1).([]StreamChunk)
	return state, chunks, args.Error(2)
}

func (m *mockRepository) PrepareMessageStream(ctx context.Context, conversationID int32, userID string, prompt string, model string, requestID string) (*PreparedMessageStream, error) {
	args := m.Called(ctx, conversationID, userID, prompt, model, requestID)
	prepared, _ := args.Get(0).(*PreparedMessageStream)
	return prepared, args.Error(1)
}

func (m *mockRepository) ClaimRunGeneration(ctx context.Context, run *ChatRun, owner runOwner, now time.Time) error {
	args := m.Called(ctx, run, owner, now)
	return args.Error(0)
}

func (m *mockRepository) FailRunAfterStartError(ctx context.Context, prepared *PreparedMessageStream, owner runOwner, completedAt time.Time) error {
	return m.Called(ctx, prepared, owner, completedAt).Error(0)
}

func (m *mockRepository) HeartbeatRunGeneration(ctx context.Context, run *ChatRun, owner runOwner, now time.Time) (bool, error) {
	args := m.Called(ctx, run, owner, now)
	return args.Bool(0), args.Error(1)
}

func (m *mockRepository) OwnsRunGeneration(ctx context.Context, run *ChatRun, owner runOwner) (bool, error) {
	args := m.Called(ctx, run, owner)
	return args.Bool(0), args.Error(1)
}

func (m *mockRepository) AppendStreamChunk(ctx context.Context, prepared *PreparedMessageStream, delta string, partialText string, updatedAt time.Time) (int32, error) {
	args := m.Called(ctx, prepared, delta, partialText, updatedAt)
	return args.Get(0).(int32), args.Error(1)
}

func (m *mockRepository) InterruptRun(ctx context.Context, prepared *PreparedMessageStream, reason string, completedAt time.Time) error {
	args := m.Called(ctx, prepared, reason, completedAt)
	return args.Error(0)
}

func (m *mockRepository) SetRunModel(ctx context.Context, prepared *PreparedMessageStream, model string) error {
	return m.Called(ctx, prepared, model).Error(0)
}

func (m *mockRepository) CompleteRun(ctx context.Context, prepared *PreparedMessageStream, assistantText, tail string, workoutDraft *workout.CreateWorkoutRequest, completedAt time.Time) (*ChatMessage, *ChatRun, error) {
	args := m.Called(ctx, prepared, assistantText, tail, workoutDraft, completedAt)
	message, _ := args.Get(0).(*ChatMessage)
	run, _ := args.Get(1).(*ChatRun)
	return message, run, args.Error(2)
}

func (m *mockRepository) FailRun(ctx context.Context, prepared *PreparedMessageStream, partialText string, failure error, completedAt time.Time) error {
	args := m.Called(ctx, prepared, partialText, failure, completedAt)
	return args.Error(0)
}

func (m *mockRepository) StopRun(ctx context.Context, conversationID, runID int32, userID string, stoppedAt time.Time) (*StopRunResponse, error) {
	args := m.Called(ctx, conversationID, runID, userID, stoppedAt)
	result, _ := args.Get(0).(*StopRunResponse)
	return result, args.Error(1)
}

type mockRecoveryDispatcher struct {
	mock.Mock
}

func (m *mockRecoveryDispatcher) EnqueueRunRecovery(ctx context.Context, request RunRecoveryRequest) error {
	args := m.Called(ctx, request)
	return args.Error(0)
}

type mockWorkoutDraftSaver struct {
	mock.Mock
}

func (m *mockWorkoutDraftSaver) SaveWorkoutTx(ctx context.Context, qtx *db.Queries, requestBody workout.CreateWorkoutRequest, userID string) (int32, error) {
	args := m.Called(ctx, qtx, requestBody, userID)
	return args.Get(0).(int32), args.Error(1)
}

func TestServiceDeleteAllConversations(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("deletes the authenticated owner's complete history without feature access", func(t *testing.T) {
		featureAccess := new(mockFeatureAccessService)
		repo := new(mockRepository)
		service := NewService(logger, featureAccess, new(mockRuntime), repo, nil)
		ctx := user.WithContext(context.Background(), "former-subscriber")
		generationCtx, cancel := service.registerRunCancellation(ctx, 91, newRunOwner(runOwnerKindAPI, "generation"))
		defer cancel()

		repo.On("DeleteAllConversations", mock.Anything, "former-subscriber", mock.AnythingOfType("time.Time")).Return(&DeleteAllConversationsResult{
			ConversationsDeleted: 73,
			StoppedRunIDs:        []int32{91},
		}, nil).Once()

		result, err := service.DeleteAllConversations(ctx)

		require.NoError(t, err)
		assert.Equal(t, int64(73), result.ConversationsDeleted)
		assert.ErrorIs(t, generationCtx.Err(), context.Canceled)
		featureAccess.AssertNotCalled(t, "HasCurrentUserFeatureAccess", mock.Anything, mock.Anything)
		repo.AssertExpectations(t)
	})

	t.Run("requires an authenticated owner without consulting feature access", func(t *testing.T) {
		featureAccess := new(mockFeatureAccessService)
		repo := new(mockRepository)
		service := NewService(logger, featureAccess, new(mockRuntime), repo, nil)

		_, err := service.DeleteAllConversations(context.Background())

		var unauthorized *apperrors.Unauthorized
		require.ErrorAs(t, err, &unauthorized)
		featureAccess.AssertNotCalled(t, "HasCurrentUserFeatureAccess", mock.Anything, mock.Anything)
		repo.AssertNotCalled(t, "DeleteAllConversations", mock.Anything, mock.Anything, mock.Anything)
	})

	t.Run("writes one content-free structured audit event", func(t *testing.T) {
		var logs bytes.Buffer
		featureAccess := new(mockFeatureAccessService)
		repo := new(mockRepository)
		service := NewService(slog.New(slog.NewJSONHandler(&logs, nil)), featureAccess, new(mockRuntime), repo, nil)
		ctx := request.WithRequestID(user.WithContext(context.Background(), "audit-user"), "request-250")
		repo.On("DeleteAllConversations", mock.Anything, "audit-user", mock.AnythingOfType("time.Time")).Return(&DeleteAllConversationsResult{
			ConversationsDeleted: 2,
			StoppedRunIDs:        []int32{91},
		}, nil).Once()

		_, err := service.DeleteAllConversations(ctx)

		require.NoError(t, err)
		assert.Equal(t, 1, bytes.Count(logs.Bytes(), []byte("\n")))
		assert.Contains(t, logs.String(), `"action":"delete_all_ai_chat_history"`)
		assert.Contains(t, logs.String(), `"actor_id":"audit-user"`)
		assert.Contains(t, logs.String(), `"request_id":"request-250"`)
		assert.Contains(t, logs.String(), `"outcome":"succeeded"`)
		assert.Contains(t, logs.String(), `"conversations_deleted":2`)
		assert.Contains(t, logs.String(), `"runs_stopped":1`)
		assert.NotContains(t, logs.String(), "title")
		assert.NotContains(t, logs.String(), "prompt")
		assert.NotContains(t, logs.String(), "token")
	})
}

func TestServiceSaveLatestWorkoutDraft(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("saves the latest draft through the repository transaction boundary", func(t *testing.T) {
		featureAccess := new(mockFeatureAccessService)
		repo := new(mockRepository)
		workoutSaver := new(mockWorkoutDraftSaver)
		service := NewService(logger, featureAccess, nil, repo, workoutSaver)
		ctx := user.WithContext(context.Background(), "user-123")
		savedWorkoutID := int32(88)
		expectedSavedAt := time.Date(2026, 4, 21, 17, 30, 0, 0, time.UTC)
		draft := workout.CreateWorkoutRequest{
			Date: "2026-04-21T12:00:00Z",
			Exercises: []workout.ExerciseInput{
				{
					Name: "Chest Supported Row",
					Sets: []workout.SetInput{
						{Reps: 10, SetType: "working"},
					},
				},
			},
		}

		featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil).Once()
		workoutSaver.On("SaveWorkoutTx", mock.Anything, (*db.Queries)(nil), draft, "user-123").Return(savedWorkoutID, nil).Once()
		repo.On("SaveLatestWorkoutDraft", mock.Anything, mock.MatchedBy(func(request SaveLatestWorkoutDraftRequest) bool {
			return request.ConversationID == 41 &&
				request.UserID == "user-123" &&
				!request.SavedAt.IsZero() &&
				request.SaveWorkout != nil
		})).Run(func(args mock.Arguments) {
			request := args.Get(1).(SaveLatestWorkoutDraftRequest)
			actualSavedAt := request.SavedAt
			assert.WithinDuration(t, time.Now().UTC(), actualSavedAt, 5*time.Second)

			workoutID, err := request.SaveWorkout(context.Background(), nil, draft, "user-123")
			require.NoError(t, err)
			assert.Equal(t, savedWorkoutID, workoutID)
		}).Return(&SavedLatestWorkoutDraft{
			WorkoutID: savedWorkoutID,
			Conversation: &Conversation{
				ID: 41,
				LatestWorkoutDraftStatus: &LatestWorkoutDraftStatus{
					IsSaved:        true,
					SavedWorkoutID: &savedWorkoutID,
					SavedAt:        &expectedSavedAt,
				},
			},
		}, nil).Once()

		resp, err := service.SaveLatestWorkoutDraft(ctx, 41, nil)

		require.NoError(t, err)
		require.NotNil(t, resp)
		assert.Equal(t, savedWorkoutID, resp.WorkoutID)
		require.NotNil(t, resp.Conversation)
		require.NotNil(t, resp.Conversation.LatestWorkoutDraftStatus)
		assert.True(t, resp.Conversation.LatestWorkoutDraftStatus.IsSaved)
		assert.Equal(t, &savedWorkoutID, resp.Conversation.LatestWorkoutDraftStatus.SavedWorkoutID)
		featureAccess.AssertExpectations(t)
		workoutSaver.AssertExpectations(t)
		repo.AssertExpectations(t)
	})

	t.Run("returns the existing saved workout when the latest draft is already saved", func(t *testing.T) {
		featureAccess := new(mockFeatureAccessService)
		repo := new(mockRepository)
		service := NewService(logger, featureAccess, nil, repo, nil)
		ctx := user.WithContext(context.Background(), "user-123")
		savedWorkoutID := int32(88)

		featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil).Once()
		repo.On("SaveLatestWorkoutDraft", mock.Anything, mock.MatchedBy(func(request SaveLatestWorkoutDraftRequest) bool {
			return request.ConversationID == 41 && request.UserID == "user-123" && request.SaveWorkout != nil
		})).Return(&SavedLatestWorkoutDraft{
			WorkoutID: savedWorkoutID,
			Conversation: &Conversation{
				ID: 41,
				LatestWorkoutDraftStatus: &LatestWorkoutDraftStatus{
					IsSaved:        true,
					SavedWorkoutID: &savedWorkoutID,
				},
			},
		}, nil).Once()

		resp, err := service.SaveLatestWorkoutDraft(ctx, 41, nil)

		require.NoError(t, err)
		require.NotNil(t, resp)
		assert.Equal(t, savedWorkoutID, resp.WorkoutID)
		featureAccess.AssertExpectations(t)
		repo.AssertExpectations(t)
	})

	t.Run("returns an explicit error when there is no latest draft to save", func(t *testing.T) {
		featureAccess := new(mockFeatureAccessService)
		repo := new(mockRepository)
		service := NewService(logger, featureAccess, nil, repo, nil)
		ctx := user.WithContext(context.Background(), "user-123")

		featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil).Once()
		repo.On("SaveLatestWorkoutDraft", mock.Anything, mock.MatchedBy(func(request SaveLatestWorkoutDraftRequest) bool {
			return request.ConversationID == 41 && request.UserID == "user-123" && request.SaveWorkout != nil
		})).Return((*SavedLatestWorkoutDraft)(nil), ErrLatestWorkoutDraftUnavailable).Once()

		resp, err := service.SaveLatestWorkoutDraft(ctx, 41, nil)

		require.Error(t, err)
		assert.Nil(t, resp)
		assert.ErrorIs(t, err, ErrLatestWorkoutDraftUnavailable)
		featureAccess.AssertExpectations(t)
		repo.AssertExpectations(t)
	})
}

func TestServicePrepareMessageStream_RequiresFeatureAccess(t *testing.T) {
	unauthorized := apperrors.NewUnauthorized("feature access", "")
	for _, tc := range []struct {
		name      string
		accessErr error
		want      error
	}{
		{name: "feature disabled", want: ErrFeatureDisabled},
		{name: "authentication failure", accessErr: unauthorized, want: unauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			featureAccess := new(mockFeatureAccessService)
			runtime := new(mockRuntime)
			repo := new(mockRepository)
			service := NewService(logger, featureAccess, runtime, repo, nil)
			runtime.On("Available").Return(true).Once()
			featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(false, tc.accessErr).Once()
			prepared, err := service.PrepareMessageStream(user.WithContext(context.Background(), "user-123"), 41, "hello", "req-123")
			require.ErrorIs(t, err, tc.want)
			assert.Nil(t, prepared)
			featureAccess.AssertExpectations(t)
			runtime.AssertExpectations(t)
			repo.AssertExpectations(t)
		})
	}
}

func TestServicePrepareMessageStream_StopsWhenTrialPromptCapReached(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	ctx := user.WithContext(context.Background(), "user-123")

	runtime.On("Available").Return(true).Once()
	featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil).Once()
	runtime.On("ModelName").Return(defaultModelName).Once()
	repo.On("PrepareMessageStream", mock.Anything, int32(41), "user-123", "hello", defaultModelName, "req-123").
		Return((*PreparedMessageStream)(nil), billing.ErrTrialPromptLimitExceeded).
		Once()

	prepared, err := service.PrepareMessageStream(ctx, 41, "hello", "req-123")

	require.ErrorIs(t, err, billing.ErrTrialPromptLimitExceeded)
	assert.Nil(t, prepared)
	featureAccess.AssertExpectations(t)
	repo.AssertExpectations(t)
	runtime.AssertExpectations(t)
}

func TestServiceRequestMessageRecovery_QueuesStaleClaimedRun(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := &GenkitRuntime{} // Local initialization failed, but another worker can recover.
	repo := new(mockRepository)
	recovery := new(mockRecoveryDispatcher)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	service.SetRecoveryDispatcher(recovery)
	ctx := user.WithContext(context.Background(), "user-123")
	expiredLease := time.Now().UTC().Add(-time.Second)

	featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil).Once()
	repo.On("GetConversation", mock.Anything, int32(41), "user-123").Return(&Conversation{ID: 41, UserID: "user-123"}, nil).Once()
	repo.On("GetActiveRunForConversation", mock.Anything, int32(41), "user-123").Return(&ChatRun{
		ID:               51,
		ConversationID:   41,
		UserID:           "user-123",
		Status:           statusStreaming,
		GenerationStatus: generationStatusGenerating,
		LeaseExpiresAt:   &expiredLease,
	}, nil).Once()
	recovery.On("EnqueueRunRecovery", mock.Anything, RunRecoveryRequest{
		ConversationID: 41,
		RunID:          51,
		UserID:         "user-123",
		Reason:         recoverReasonStreamReconnect,
	}).Return(nil).Once()

	resp, err := service.RequestMessageRecovery(ctx, 41, "")

	require.NoError(t, err)
	require.NotNil(t, resp)
	assert.Equal(t, recoverStatusQueued, resp.Status)
	assert.Equal(t, int32(51), resp.RunID)
	featureAccess.AssertExpectations(t)
	repo.AssertExpectations(t)
	recovery.AssertExpectations(t)
}

func TestServiceStreamMessage_CompletesRun(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Date(2026, 3, 26, 17, 30, 0, 0, time.UTC)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			UserMessageID:      60,
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		History: []ChatMessage{
			{Role: roleUser, Content: "previous user", Status: statusCompleted},
			{Role: roleAssistant, Content: "previous assistant", Status: statusCompleted},
		},
		Prompt: "new prompt",
	}
	workoutDraft := &workout.CreateWorkoutRequest{
		Date: "2026-03-26T17:30:00Z",
		Exercises: []workout.ExerciseInput{
			{
				Name: "Goblet Squat",
				Sets: []workout.SetInput{
					{Reps: 10, SetType: "working"},
				},
			},
		},
	}

	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{
		{Role: roleUser, Text: "previous user"},
		{Role: roleAssistant, Text: "previous assistant"},
	}, mock.Anything).Run(func(args mock.Arguments) {
		source, ok := trainingProfileSourceFromContext(args.Get(0).(context.Context))
		require.True(t, ok)
		assert.Equal(t, int32(41), source.ConversationID)
		assert.Equal(t, int32(60), source.MessageID)
		onChunk := args.Get(3).(func(string) error)
		_ = onChunk("hello ")
		_ = onChunk("world")
	}).Return(&StreamDone{
		Model:        defaultModelName,
		Text:         "hello world",
		WorkoutDraft: workoutDraft,
		ToolCalls:    []string{workoutDraftToolName, updateTrainingProfileToolName},
	}, nil).Once()
	repo.On("AppendStreamChunk", mock.Anything, prepared, "hello ", "hello ", mock.AnythingOfType("time.Time")).Return(int32(1), nil).Once()
	repo.On("CompleteRun", mock.Anything, prepared, "hello world", "world", workoutDraft, mock.AnythingOfType("time.Time")).Return(&ChatMessage{
		ID:             61,
		ConversationID: 41,
		UserID:         "user-123",
		Status:         statusCompleted,
		CreatedAt:      now,
		UpdatedAt:      now,
		CompletedAt:    &now,
	}, &ChatRun{
		ID:                 51,
		ConversationID:     41,
		UserID:             "user-123",
		AssistantMessageID: 61,
		Model:              defaultModelName,
		Status:             statusCompleted,
		WorkoutDraft:       workoutDraft,
		CreatedAt:          now,
		UpdatedAt:          now,
		StartedAt:          now,
		CompletedAt:        &now,
	}, nil).Once()

	done, err := service.StreamMessage(context.Background(), prepared, func(StreamChunk) error { return nil })

	require.NoError(t, err)
	require.NotNil(t, done)
	assert.Equal(t, "hello world", done.Text)
	assert.Equal(t, int32(51), done.RunID)
	assert.Equal(t, workoutDraft, done.WorkoutDraft)
	assert.Equal(t, []string{workoutDraftToolName, updateTrainingProfileToolName}, done.ToolCalls)
	repo.AssertNotCalled(t, "FailRun", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestToRuntimeHistory_IncludesVisibleStoppedAssistantOutput(t *testing.T) {
	history := []ChatMessage{
		{Role: roleUser, Content: " first prompt ", Status: statusCompleted},
		{Role: roleAssistant, Content: " first answer ", Status: statusCompleted},
		{Role: roleUser, Content: "second prompt", Status: statusCompleted},
		{Role: roleAssistant, Content: " partial stopped answer ", Status: statusStopped},
		{Role: roleAssistant, Content: "failed answer", Status: statusFailed},
		{Role: roleAssistant, Content: "streaming answer", Status: statusStreaming},
		{Role: roleAssistant, Content: "   ", Status: statusStopped},
		{Role: roleUser, Content: "stopped user input", Status: statusStopped},
	}

	assert.Equal(t, []RuntimeChatMessage{
		{Role: roleUser, Text: "first prompt"},
		{Role: roleAssistant, Text: "first answer"},
		{Role: roleUser, Text: "second prompt"},
		{Role: roleAssistant, Text: "partial stopped answer"},
	}, toRuntimeHistory(history))
}

func TestServiceStreamMessage_FailsRunOnDisconnect(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}

	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{}, mock.Anything).Run(func(args mock.Arguments) {
		onChunk := args.Get(3).(func(string) error)
		err := onChunk("partial ")
		require.ErrorIs(t, err, ErrStreamDisconnected)
	}).Return((*StreamDone)(nil), ErrStreamDisconnected).Once()
	repo.On("AppendStreamChunk", mock.Anything, prepared, "partial ", "partial ", mock.AnythingOfType("time.Time")).Return(int32(1), nil).Once()
	repo.On("FailRun", mock.Anything, prepared, "partial ", ErrStreamDisconnected, mock.AnythingOfType("time.Time")).Return(nil).Once()

	done, err := service.StreamMessage(context.Background(), prepared, func(StreamChunk) error {
		return errors.New("broken pipe")
	})

	require.Error(t, err)
	assert.Nil(t, done)
	assert.ErrorIs(t, err, ErrStreamDisconnected)
	repo.AssertNotCalled(t, "CompleteRun", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceStreamMessage_FailsRunOnRuntimeError(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}
	expectedErr := errors.New("provider failed")

	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{}, mock.Anything).Run(func(args mock.Arguments) {
		onChunk := args.Get(3).(func(string) error)
		_ = onChunk("partial ")
	}).Return((*StreamDone)(nil), expectedErr).Once()
	repo.On("AppendStreamChunk", mock.Anything, prepared, "partial ", "partial ", mock.AnythingOfType("time.Time")).Return(int32(1), nil).Once()
	repo.On("FailRun", mock.Anything, prepared, "partial ", expectedErr, mock.AnythingOfType("time.Time")).Return(nil).Once()

	done, err := service.StreamMessage(context.Background(), prepared, func(StreamChunk) error { return nil })

	require.Error(t, err)
	assert.Nil(t, done)
	assert.ErrorIs(t, err, expectedErr)
	repo.AssertNotCalled(t, "CompleteRun", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceStartMessageGeneration_ContinuesAfterCallerContextCanceled(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Date(2026, 3, 26, 17, 30, 0, 0, time.UTC)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:               51,
			ConversationID:   41,
			UserID:           "user-123",
			Model:            defaultModelName,
			Status:           statusStreaming,
			GenerationStatus: generationStatusQueued,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}

	repo.On("ClaimRunGeneration", mock.Anything, prepared.Run, mock.Anything, mock.AnythingOfType("time.Time")).Run(func(args mock.Arguments) {
		run := args.Get(1).(*ChatRun)
		run.GenerationStatus = generationStatusGenerating
		run.GenerationOwner = stringPtr("api:test")
	}).Return(nil).Once()
	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{}, mock.Anything).Run(func(args mock.Arguments) {
		streamCtx := args.Get(0).(context.Context)
		require.NoError(t, streamCtx.Err())
	}).Return(&StreamDone{
		Model: defaultModelName,
		Text:  "hello",
	}, nil).Once()
	repo.On("CompleteRun", mock.Anything, prepared, "hello", "hello", (*workout.CreateWorkoutRequest)(nil), mock.AnythingOfType("time.Time")).Return(&ChatMessage{
		ID:             61,
		ConversationID: 41,
		UserID:         "user-123",
		Status:         statusCompleted,
		CreatedAt:      now,
		UpdatedAt:      now,
		CompletedAt:    &now,
	}, &ChatRun{
		ID:             51,
		ConversationID: 41,
		UserID:         "user-123",
		Model:          defaultModelName,
		Status:         statusCompleted,
		CreatedAt:      now,
		UpdatedAt:      now,
		StartedAt:      now,
		CompletedAt:    &now,
	}, nil).Once()

	ctx, cancel := context.WithCancel(context.Background())
	require.NoError(t, service.StartMessageGeneration(ctx, prepared))
	cancel()

	// The service still updates prepared after CompleteRun returns, and the
	// assertions below read it, so wait for the whole generation.
	drain, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	require.NoError(t, service.WaitForGenerations(drain))

	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceStartMessageGeneration_StopDuringClaimCancelsBeforeRuntimeStarts(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:               51,
			ConversationID:   41,
			UserID:           "user-123",
			Status:           statusStreaming,
			GenerationStatus: generationStatusQueued,
		},
		AssistantMessage: &ChatMessage{ID: 61, ConversationID: 41, UserID: "user-123", Status: statusStreaming},
		Prompt:           "new prompt",
	}
	claimStarted := make(chan struct{})
	releaseClaim := make(chan struct{})
	startResult := make(chan error, 1)

	repo.On("ClaimRunGeneration", mock.Anything, prepared.Run, mock.Anything, mock.AnythingOfType("time.Time")).Run(func(args mock.Arguments) {
		close(claimStarted)
		<-releaseClaim
	}).Return(context.Canceled).Once()
	repo.On("FailRunAfterStartError", mock.Anything, prepared, mock.Anything, mock.AnythingOfType("time.Time")).Return(pgx.ErrNoRows).Once()
	featureAccess.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil).Once()
	repo.On("StopRun", mock.Anything, int32(41), int32(51), "user-123", mock.AnythingOfType("time.Time")).Return(&StopRunResponse{
		ConversationID: 41,
		RunID:          51,
		MessageID:      61,
		Status:         statusStopped,
	}, nil).Once()

	go func() {
		startResult <- service.StartMessageGeneration(context.Background(), prepared)
	}()
	<-claimStarted

	_, err := service.StopRun(user.WithContext(context.Background(), "user-123"), 41, 51)
	require.NoError(t, err)
	close(releaseClaim)
	require.ErrorIs(t, <-startResult, context.Canceled)
	runtime.AssertNotCalled(t, "StreamChat", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	repo.AssertExpectations(t)
}

func TestServiceStartMessageGeneration_RetriesFailedStartCleanup(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, nil, runtime, repo, nil)
	prepared := preparedStreamFixture()
	claimErr := errors.New("claim connection lost")
	cleanupErr := errors.New("cleanup connection briefly unavailable")
	var owner runOwner
	repo.On("ClaimRunGeneration", mock.Anything, prepared.Run, mock.Anything, mock.AnythingOfType("time.Time")).Run(func(args mock.Arguments) {
		owner = args.Get(2).(runOwner)
	}).Return(claimErr).Once()
	cleanupOwner := mock.MatchedBy(func(got runOwner) bool { return got == owner })
	retry := repo.On("FailRunAfterStartError", mock.Anything, prepared, cleanupOwner, mock.AnythingOfType("time.Time")).Return(cleanupErr).Once()
	repo.On("FailRunAfterStartError", mock.Anything, prepared, cleanupOwner, mock.AnythingOfType("time.Time")).NotBefore(retry).Return(nil).Once()

	require.ErrorIs(t, service.StartMessageGeneration(context.Background(), prepared), claimErr)
	runtime.AssertNotCalled(t, "StreamChat", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	repo.AssertExpectations(t)
}

func TestServiceStartMessageGeneration_RemoteStopCancelsOnOwnershipPoll(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:               51,
			ConversationID:   41,
			UserID:           "user-123",
			Status:           statusStreaming,
			GenerationStatus: generationStatusQueued,
		},
		AssistantMessage: &ChatMessage{ID: 61, ConversationID: 41, UserID: "user-123", Status: statusStreaming},
		Prompt:           "new prompt",
	}
	canceled := make(chan struct{})

	repo.On("ClaimRunGeneration", mock.Anything, prepared.Run, mock.Anything, mock.AnythingOfType("time.Time")).Run(func(args mock.Arguments) {
		prepared.Run.GenerationStatus = generationStatusGenerating
		prepared.Run.GenerationOwner = stringPtr(args.Get(2).(runOwner).Value())
	}).Return(nil).Once()
	repo.On("OwnsRunGeneration", mock.Anything, prepared.Run, mock.Anything).Return(false, nil).Once()
	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{}, mock.Anything).Run(func(args mock.Arguments) {
		<-args.Get(0).(context.Context).Done()
		close(canceled)
	}).Return((*StreamDone)(nil), context.Canceled).Once()

	require.NoError(t, service.StartMessageGeneration(context.Background(), prepared))
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("generation was not canceled after durable ownership was cleared")
	}
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceRecoverStreamingRun_InterruptsStalePartialRun(t *testing.T) {
	cases := []struct {
		name     string
		content  string
		sequence int32
		attempts int32
	}{
		{name: "text and chunks", content: "partial answer", sequence: 1},
		{name: "text without chunks", content: "  partial answer  "},
		{name: "chunks without text", sequence: 1},
		{name: "partial output before exhausted attempts", content: "partial answer", attempts: maxGenerationAttempts},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			featureAccess := new(mockFeatureAccessService)
			runtime := new(mockRuntime)
			repo := new(mockRepository)
			service := NewService(logger, featureAccess, runtime, repo, nil)
			now := time.Date(2026, 3, 26, 17, 30, 0, 0, time.UTC)
			expiredLease := now.Add(-time.Second)
			prepared := &PreparedMessageStream{
				Conversation: &Conversation{ID: 41, UserID: "user-123"},
				Run: &ChatRun{
					ID:                 51,
					ConversationID:     41,
					UserID:             "user-123",
					AssistantMessageID: 61,
					Model:              defaultModelName,
					Status:             statusStreaming,
					GenerationStatus:   generationStatusGenerating,
					LeaseExpiresAt:     &expiredLease,
					GenerationAttempt:  tc.attempts,
				},
				AssistantMessage: &ChatMessage{
					ID:             61,
					ConversationID: 41,
					UserID:         "user-123",
					Content:        tc.content,
					Status:         statusStreaming,
				},
				Prompt:       "new prompt",
				LastSequence: tc.sequence,
			}

			runtime.On("Available").Return(true).Once()
			repo.On("LoadPreparedRunForRecovery", mock.Anything, int32(51), "user-123").Return(prepared, nil).Once()
			repo.On("InterruptRun", mock.Anything, prepared, interruptionReasonStalePartial, mock.AnythingOfType("time.Time")).Return(nil).Once()

			err := service.RecoverStreamingRun(context.Background(), RunRecoveryRequest{
				ConversationID: 41,
				RunID:          51,
				UserID:         "user-123",
				Reason:         recoverReasonStreamReconnect,
			})

			require.NoError(t, err)
			repo.AssertNotCalled(t, "ClaimRunGeneration", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
			runtime.AssertNotCalled(t, "StreamChat", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
			runtime.AssertExpectations(t)
			repo.AssertExpectations(t)
		})
	}
}

func TestServiceRecoverStreamingRun_InterruptsRunWhenGenerationAttemptsExhausted(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Date(2026, 3, 26, 17, 30, 0, 0, time.UTC)
	expiredLease := now.Add(-time.Second)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &expiredLease,
			GenerationAttempt:  maxGenerationAttempts,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}

	runtime.On("Available").Return(true).Once()
	repo.On("LoadPreparedRunForRecovery", mock.Anything, int32(51), "user-123").Return(prepared, nil).Once()
	repo.On("InterruptRun", mock.Anything, prepared, interruptionReasonAttemptsExhausted, mock.AnythingOfType("time.Time")).Return(nil).Once()

	err := service.RecoverStreamingRun(context.Background(), RunRecoveryRequest{
		ConversationID: 41,
		RunID:          51,
		UserID:         "user-123",
		Reason:         recoverReasonStreamReconnect,
	})

	require.NoError(t, err)
	repo.AssertNotCalled(t, "ClaimRunGeneration", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertNotCalled(t, "StreamChat", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceRecoverStreamingRun_ReclaimsStaleClaimedRun(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Date(2026, 3, 26, 17, 30, 0, 0, time.UTC)
	expiredLease := now.Add(-time.Second)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &expiredLease,
			UpdatedAt:          now,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		History: []ChatMessage{
			{Role: roleUser, Content: "previous user", Status: statusCompleted},
		},
		Prompt: "new prompt",
	}

	runtime.On("Available").Return(true).Once()
	repo.On("LoadPreparedRunForRecovery", mock.Anything, int32(51), "user-123").Return(prepared, nil).Once()
	repo.On("ClaimRunGeneration", mock.Anything, prepared.Run, mock.Anything, mock.AnythingOfType("time.Time")).Run(func(args mock.Arguments) {
		run := args.Get(1).(*ChatRun)
		run.GenerationStatus = generationStatusGenerating
		run.GenerationOwner = stringPtr("inngest:run-51")
		run.UpdatedAt = now
	}).Return(nil).Once()
	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{
		{Role: roleUser, Text: "previous user"},
	}, mock.Anything).Run(func(args mock.Arguments) {
		onChunk := args.Get(3).(func(string) error)
		require.NoError(t, onChunk("hello "))
		require.NoError(t, onChunk("world"))
	}).Return(&StreamDone{
		Model: defaultModelName,
		Text:  "hello world",
	}, nil).Once()
	repo.On("AppendStreamChunk", mock.Anything, prepared, "hello ", "hello ", mock.AnythingOfType("time.Time")).Return(int32(1), nil).Once()
	repo.On("CompleteRun", mock.Anything, prepared, "hello world", "world", (*workout.CreateWorkoutRequest)(nil), mock.AnythingOfType("time.Time")).Return(&ChatMessage{
		ID:             61,
		ConversationID: 41,
		UserID:         "user-123",
		Status:         statusCompleted,
		CreatedAt:      now,
		UpdatedAt:      now,
		CompletedAt:    &now,
	}, &ChatRun{
		ID:                 51,
		ConversationID:     41,
		UserID:             "user-123",
		AssistantMessageID: 61,
		Model:              defaultModelName,
		Status:             statusCompleted,
		CreatedAt:          now,
		UpdatedAt:          now,
		StartedAt:          now,
		CompletedAt:        &now,
	}, nil).Once()

	err := service.RecoverStreamingRun(context.Background(), RunRecoveryRequest{
		ConversationID: 41,
		RunID:          51,
		UserID:         "user-123",
		Reason:         recoverReasonStreamReconnect,
	})

	require.NoError(t, err)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceRecoverStreamingRun_SkipsFreshClaimedRun(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	validLease := time.Now().UTC().Add(generationLeaseDuration)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &validLease,
			UpdatedAt:          time.Now().UTC(),
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}

	runtime.On("Available").Return(true).Once()
	repo.On("LoadPreparedRunForRecovery", mock.Anything, int32(51), "user-123").Return(prepared, nil).Once()

	err := service.RecoverStreamingRun(context.Background(), RunRecoveryRequest{
		ConversationID: 41,
		RunID:          51,
		UserID:         "user-123",
		Reason:         recoverReasonStreamReconnect,
	})

	require.NoError(t, err)
	repo.AssertNotCalled(t, "ClaimRunGeneration", mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	repo.AssertExpectations(t)
	runtime.AssertExpectations(t)
}

func TestServiceResumeMessageStream_ReplaysWhileRunActiveAndCompletes(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Date(2026, 3, 26, 17, 31, 0, 0, time.UTC)
	prepared := &PreparedResumeStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Content:        "hello",
			Status:         statusStreaming,
		},
		AfterSequence: 1,
		LastSequence:  1,
	}
	completed := &PreparedResumeStream{
		Conversation: prepared.Conversation,
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusCompleted,
			WorkoutDraft: &workout.CreateWorkoutRequest{
				Date: "2026-03-26T17:31:00Z",
				Exercises: []workout.ExerciseInput{
					{
						Name: "Bench Press",
						Sets: []workout.SetInput{
							{Reps: 8, SetType: "working"},
						},
					},
				},
			},
			CompletedAt: &now,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Content:        "hello world",
			Status:         statusCompleted,
			CompletedAt:    &now,
		},
		AfterSequence: 4,
		LastSequence:  4,
	}

	repo.On("PollStream", mock.Anything, int32(41), int32(51), "user-123", int32(1)).Return(completed.Run, []StreamChunk{
		{Delta: " ", Sequence: 2},
		{Delta: "world", Sequence: 4},
	}, nil).Once()
	repo.On("LoadPreparedRunForResume", mock.Anything, int32(41), int32(51), "user-123", int32(4)).Return(completed, nil).Once()

	var seen []StreamChunk
	done, err := service.ResumeMessageStream(context.Background(), prepared, func(chunk StreamChunk) error {
		seen = append(seen, chunk)
		return nil
	})

	require.NoError(t, err)
	require.NotNil(t, done)
	assert.Equal(t, []StreamChunk{
		{Delta: " ", Sequence: 2},
		{Delta: "world", Sequence: 4},
	}, seen)
	assert.Equal(t, "hello world", done.Text)
	assert.Equal(t, int32(4), done.Sequence)
	require.NotNil(t, done.WorkoutDraft)
	assert.Equal(t, "2026-03-26T17:31:00Z", done.WorkoutDraft.Date)
	repo.AssertExpectations(t)
}

func TestServiceResumeMessageStream_EndsWhenRunAwaitsRecovery(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	expiredLease := time.Now().UTC().Add(-time.Second)
	prepared := &PreparedResumeStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &expiredLease,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Content:        "partial",
			Status:         statusStreaming,
		},
		AfterSequence: 1,
		LastSequence:  1,
	}
	awaitingRecovery := &PreparedResumeStream{
		Conversation: prepared.Conversation,
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &expiredLease,
		},
		AssistantMessage: prepared.AssistantMessage,
		AfterSequence:    1,
		LastSequence:     1,
	}

	repo.On("PollStream", mock.Anything, int32(41), int32(51), "user-123", int32(1)).Return(awaitingRecovery.Run, []StreamChunk{
		{Delta: " more", Sequence: 2},
	}, nil).Once()
	repo.On("PollStream", mock.Anything, int32(41), int32(51), "user-123", int32(2)).Return(awaitingRecovery.Run, []StreamChunk{}, nil).Once()

	var seen []StreamChunk
	done, err := service.ResumeMessageStream(context.Background(), prepared, func(chunk StreamChunk) error {
		seen = append(seen, chunk)
		return nil
	})

	require.ErrorIs(t, err, ErrStreamAwaitingRecovery)
	assert.Nil(t, done)
	assert.Equal(t, []StreamChunk{{Delta: " more", Sequence: 2}}, seen)
	repo.AssertExpectations(t)
}

func TestServiceResumeMessageStream_EndsWhenClaimedRunTurnsStale(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Now().UTC()
	validLease := now.Add(generationLeaseDuration)
	expiredLease := now.Add(-time.Second)
	prepared := &PreparedResumeStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &validLease,
			UpdatedAt:          now,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Content:        "partial",
			Status:         statusStreaming,
		},
		AfterSequence: 1,
		LastSequence:  1,
	}
	staleClaimed := &PreparedResumeStream{
		Conversation: prepared.Conversation,
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
			GenerationStatus:   generationStatusGenerating,
			LeaseExpiresAt:     &expiredLease,
			UpdatedAt:          now,
		},
		AssistantMessage: prepared.AssistantMessage,
		AfterSequence:    1,
		LastSequence:     1,
	}

	repo.On("PollStream", mock.Anything, int32(41), int32(51), "user-123", int32(1)).Return(staleClaimed.Run, []StreamChunk{}, nil).Once()

	done, err := service.ResumeMessageStream(context.Background(), prepared, func(StreamChunk) error {
		return nil
	})

	require.ErrorIs(t, err, ErrStreamAwaitingRecovery)
	assert.Nil(t, done)
	repo.AssertExpectations(t)
}

func TestServiceAbortPreparedMessageStream_PersistsFailure(t *testing.T) {
	for _, sentinel := range []error{ErrStreamNotStarted, ErrStreamDisconnected, ErrGenerationTimeout, errors.New("provider failed")} {
		t.Run(sentinel.Error(), func(t *testing.T) {
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			repo := new(mockRepository)
			service := NewService(logger, nil, nil, repo, nil)
			prepared := &PreparedMessageStream{
				Conversation:     &Conversation{ID: 41, UserID: "user-123"},
				Run:              &ChatRun{ID: 51, Status: statusStreaming},
				AssistantMessage: &ChatMessage{ID: 61, Status: statusStreaming, Content: " partial "},
			}
			failure := fmt.Errorf("stream failure: %w", sentinel)
			var persisted error
			repo.On("FailRun", mock.Anything, prepared, " partial ", mock.Anything, mock.AnythingOfType("time.Time")).
				Run(func(args mock.Arguments) { persisted = args.Get(3).(error) }).
				Return(nil).Once()

			err := service.AbortPreparedMessageStream(context.Background(), prepared, failure)

			require.NoError(t, err)
			require.Same(t, failure, persisted)
			require.ErrorIs(t, persisted, sentinel)
			assert.Equal(t, statusFailed, prepared.Run.Status)
			assert.Equal(t, statusFailed, prepared.AssistantMessage.Status)
			assert.Equal(t, " partial ", prepared.AssistantMessage.Content)
			require.NotNil(t, prepared.Run.ErrorMessage)
			require.NotNil(t, prepared.AssistantMessage.ErrorMessage)
			assert.Equal(t, failure.Error(), *prepared.Run.ErrorMessage)
			assert.Equal(t, failure.Error(), *prepared.AssistantMessage.ErrorMessage)
			assert.NotNil(t, prepared.Run.CompletedAt)
			assert.NotNil(t, prepared.AssistantMessage.CompletedAt)
			repo.AssertExpectations(t)
		})
	}
}

func TestServiceStreamMessage_PersistsCompletionWhenRequestContextCanceled(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	now := time.Date(2026, 3, 26, 17, 40, 0, 0, time.UTC)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{}, mock.Anything).
		Return(&StreamDone{
			Model: defaultModelName,
			Text:  "hello world",
		}, nil).Once()
	repo.On(
		"CompleteRun",
		mock.MatchedBy(func(ctx context.Context) bool { return ctx.Err() == nil }),
		prepared,
		"hello world",
		"hello world",
		(*workout.CreateWorkoutRequest)(nil),
		mock.AnythingOfType("time.Time"),
	).Return(&ChatMessage{
		ID:             61,
		ConversationID: 41,
		UserID:         "user-123",
		Status:         statusCompleted,
		CreatedAt:      now,
		UpdatedAt:      now,
		CompletedAt:    &now,
	}, &ChatRun{
		ID:                 51,
		ConversationID:     41,
		UserID:             "user-123",
		AssistantMessageID: 61,
		Model:              defaultModelName,
		Status:             statusCompleted,
		CreatedAt:          now,
		UpdatedAt:          now,
		StartedAt:          now,
		CompletedAt:        &now,
	}, nil).Once()

	done, err := service.StreamMessage(ctx, prepared, func(StreamChunk) error { return nil })

	require.NoError(t, err)
	require.NotNil(t, done)
	assert.Equal(t, "hello world", done.Text)
	repo.AssertNotCalled(t, "FailRun", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func TestServiceStreamMessage_PersistsFailureWhenRequestContextCanceled(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	featureAccess := new(mockFeatureAccessService)
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, featureAccess, runtime, repo, nil)
	prepared := &PreparedMessageStream{
		Conversation: &Conversation{ID: 41, UserID: "user-123"},
		Run: &ChatRun{
			ID:                 51,
			ConversationID:     41,
			UserID:             "user-123",
			AssistantMessageID: 61,
			Model:              defaultModelName,
			Status:             statusStreaming,
		},
		AssistantMessage: &ChatMessage{
			ID:             61,
			ConversationID: 41,
			UserID:         "user-123",
			Status:         statusStreaming,
		},
		Prompt: "new prompt",
	}
	expectedErr := errors.New("provider failed")

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	runtime.On("StreamChat", mock.Anything, "new prompt", []RuntimeChatMessage{}, mock.Anything).Run(func(args mock.Arguments) {
		onChunk := args.Get(3).(func(string) error)
		_ = onChunk("partial ")
	}).Return((*StreamDone)(nil), expectedErr).Once()
	repo.On("AppendStreamChunk", mock.Anything, prepared, "partial ", "partial ", mock.AnythingOfType("time.Time")).Return(int32(1), nil).Once()
	repo.On(
		"FailRun",
		mock.MatchedBy(func(ctx context.Context) bool { return ctx.Err() == nil }),
		prepared,
		"partial ",
		expectedErr,
		mock.AnythingOfType("time.Time"),
	).Return(nil).Once()

	done, err := service.StreamMessage(ctx, prepared, func(StreamChunk) error { return nil })

	require.Error(t, err)
	assert.Nil(t, done)
	assert.ErrorIs(t, err, expectedErr)
	repo.AssertNotCalled(t, "CompleteRun", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything)
	runtime.AssertExpectations(t)
	repo.AssertExpectations(t)
}

func stringPtr(value string) *string {
	return &value
}

func TestServiceWaitForGenerationsOutlastsDisconnectedReader(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := new(mockRuntime)
	repo := new(mockRepository)
	service := NewService(logger, nil, runtime, repo, nil)
	prepared := preparedStreamFixture()
	release := make(chan struct{})
	var completed atomic.Bool
	repo.On("ClaimRunGeneration", mock.Anything, prepared.Run, mock.Anything, mock.AnythingOfType("time.Time")).Return(nil).Once()
	runtime.On("StreamChat", mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(mock.Arguments) {
		<-release
	}).Return(&StreamDone{Model: defaultModelName, Text: "hello"}, nil).Once()
	repo.On("CompleteRun", mock.Anything, prepared, "hello", "hello", (*workout.CreateWorkoutRequest)(nil), mock.AnythingOfType("time.Time")).Run(func(mock.Arguments) {
		completed.Store(true)
	}).Return(prepared.AssistantMessage, prepared.Run, nil).Once()

	require.NoError(t, service.WaitForGenerations(context.Background()))

	reader, disconnect := context.WithCancel(context.Background())
	require.NoError(t, service.StartMessageGeneration(reader, prepared))
	disconnect()

	deadline, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	err := service.WaitForGenerations(deadline)
	require.ErrorIs(t, err, context.DeadlineExceeded)
	require.ErrorContains(t, err, "1 ai chat generations")

	time.AfterFunc(100*time.Millisecond, func() { close(release) })
	drain, cancelDrain := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelDrain()
	require.NoError(t, service.WaitForGenerations(drain))
	require.True(t, completed.Load(), "the answer must be saved before the drain ends")
	repo.AssertExpectations(t)
}
