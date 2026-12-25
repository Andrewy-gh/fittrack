package aichat

import (
	"context"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"io"
	"log/slog"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat/streamevent"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/genkit"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func TestExhaustedWorkoutRepairPreservesEditableDraftAndConversation(t *testing.T) {
	if testing.Short() {
		t.Skip("requires isolated PostgreSQL")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	const userID = "aichat-exhausted-workout-repair"
	ctx := user.WithContext(context.Background(), userID)
	seedAIChatRepositoryTestUser(t, pool, userID)
	defer func() {
		_, err := pool.Exec(ctx, "DELETE FROM users WHERE user_id = $1", userID)
		require.NoError(t, err)
	}()

	const revise = "Revise it for a bodyweight workout with no bench."
	const retry = "Can we try again?"
	var revising atomic.Bool
	var rejectedAttempts atomic.Int32
	var recoveryInHistory atomic.Bool
	g := genkit.Init(ctx)
	genkit.DefineModelAction(g, defaultModelName, &ai.ModelOptions{Supports: &ai.ModelSupports{
		Output: []string{"text", "json"}, Constrained: ai.ConstrainedSupportAll, Multiturn: true, SystemRole: true, Tools: true,
	}}, func(_ context.Context, req *ai.ModelRequest, _ any, _ ai.ModelStreamCallback) (*ai.ModelResponse, error) {
		message := req.Messages[len(req.Messages)-1]
		var part *ai.Part
		switch {
		case req.Output != nil && len(req.Output.Schema) > 0:
			payload := ordinaryDraftJSON
			if revising.Load() {
				rejectedAttempts.Add(1)
				payload = strings.Replace(payload, "Pushups", "Bench Dip", 1)
			}
			part = ai.NewTextPart(payload)
		case message.Role == ai.RoleTool:
			part = ai.NewTextPart("Your draft is ready.")
		case message.Content[0].Text == retry:
			previous := req.Messages[len(req.Messages)-2]
			recoveryInHistory.Store(previous.Role == ai.RoleModel && strings.Contains(previous.Content[0].Text, "couldn't finalize"))
			part = ai.NewTextPart("Yes, let's try again.")
		default:
			revising.Store(message.Content[0].Text == revise)
			part = ai.NewToolRequestPart(&ai.ToolRequest{Name: workoutDraftToolName, Ref: "draft", Input: map[string]any{
				"equipment": "bodyweight, no bench", "sessionDuration": 10, "workoutFocus": "push", "injuries": "none",
			}})
		}
		return &ai.ModelResponse{Message: ai.NewModelMessage(part), FinishReason: ai.FinishReasonStop}, nil
	})
	runtime := &GenkitRuntime{available: true, modelName: defaultModelName, g: g, workoutDraftTool: defineWorkoutDraftTool(g, defaultModelName)}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := NewRepository(logger, db.New(pool), pool)
	access := new(mockFeatureAccessService)
	access.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil)
	service := NewService(logger, access, runtime, repo, nil)
	conversation, err := service.CreateConversation(ctx)
	require.NoError(t, err)

	stream := func(prompt string) (*PreparedMessageStream, *StreamDone) {
		t.Helper()
		prepared, err := service.PrepareMessageStream(ctx, conversation.ID, prompt, "test-repair")
		require.NoError(t, err)
		done, err := service.StreamMessage(ctx, prepared, nil)
		require.NoError(t, err)
		return prepared, done
	}
	_, original := stream("Draft a push workout.")
	require.NotNil(t, original.WorkoutDraft)

	prepared, rejected := stream(revise)
	require.EqualValues(t, 2, rejectedAttempts.Load())
	require.Contains(t, rejected.Text, "couldn't finalize")
	require.Contains(t, rejected.Text, "try again")
	require.Nil(t, rejected.WorkoutDraft)

	resume, err := service.PrepareResumeMessageStream(ctx, conversation.ID, prepared.Run.ID, 0)
	require.NoError(t, err)
	resumed, err := service.ResumeMessageStream(ctx, resume, nil)
	require.NoError(t, err)
	completed, ok := streamevent.ParseDoneStatus(statusCompleted)
	require.True(t, ok)
	require.Equal(t, completed, resumed.Status)
	require.Equal(t, rejected.Text, resumed.Text)
	require.Nil(t, resumed.WorkoutDraft)

	detail, err := service.GetConversation(ctx, conversation.ID)
	require.NoError(t, err)
	require.Nil(t, detail.ActiveRun)
	require.Equal(t, original.WorkoutDraft, detail.Conversation.LatestWorkoutDraft)
	require.Equal(t, &original.RunID, detail.Conversation.LatestWorkoutDraftStatus.SourceRunID)
	require.False(t, detail.Conversation.LatestWorkoutDraftStatus.IsSaved)
	_, err = service.SaveEditedWorkoutDraft(ctx, conversation.ID, SaveEditedWorkoutDraftInput{
		SourceRunID: &rejected.RunID,
		Workout:     &workout.CreateWorkoutHTTPBody{CreateWorkoutRequest: *original.WorkoutDraft},
	})
	require.ErrorIs(t, err, ErrLatestWorkoutDraftSuperseded)

	stream(retry)
	require.True(t, recoveryInHistory.Load(), "the retry should see the completed recovery message in conversation history")
}
