package aichat

import (
	"context"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"log/slog"
	"strings"
	"testing"

	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/genkit"
	"github.com/stretchr/testify/require"
)

func TestRecoveredGenerationUsesAdmittedSystemPrompt(t *testing.T) {
	if testing.Short() {
		t.Skip("requires PostgreSQL")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	const owner = "budget-prompt-snapshot"
	ctx := user.WithContext(context.Background(), owner)
	seedAIChatRepositoryTestUser(t, pool, owner)
	defer pool.Exec(ctx, "DELETE FROM users WHERE user_id=$1", owner)
	repo := NewRepository(slog.Default(), db.New(pool), pool)
	convo, err := repo.CreateConversation(ctx, owner)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO user_training_profile(user_id,available_equipment) VALUES ($1,'["admitted-kettlebell"]')`, owner)
	require.NoError(t, err)
	prepared, err := repo.PrepareMessageStream(ctx, convo.ID, owner, "hello", defaultModelName, "prompt-test")
	require.NoError(t, err)
	require.Contains(t, prepared.systemPrompt, "admitted-kettlebell")
	_, err = pool.Exec(ctx, `DELETE FROM user_training_profile WHERE user_id=$1`, owner)
	require.NoError(t, err)
	recovered, err := repo.LoadPreparedRunForRecovery(ctx, prepared.Run.ID, owner)
	require.NoError(t, err)
	g := genkit.Init(ctx)
	var received string
	genkit.DefineModelAction(g, defaultModelName, &ai.ModelOptions{Supports: &ai.ModelSupports{SystemRole: true, Tools: true, Multiturn: true}}, func(_ context.Context, req *ai.ModelRequest, _ any, _ ai.ModelStreamCallback) (*ai.ModelResponse, error) {
		received = req.Messages[0].Content[0].Text
		return &ai.ModelResponse{Message: ai.NewModelMessage(ai.NewTextPart("hello")), FinishReason: ai.FinishReasonStop}, nil
	})
	rt := &GenkitRuntime{available: true, g: g, modelName: defaultModelName, dataReader: repo, workoutDraftTool: defineWorkoutDraftTool(g, defaultModelName)}
	service := NewService(slog.Default(), nil, rt, repo, nil)
	expectModelDeltas(t, defaultModelName, 1, 0, 0)
	_, err = service.StreamMessage(ctx, recovered, nil)
	require.NoError(t, err)
	require.Equal(t, prepared.systemPrompt, received)
}

func TestStreamChatRejectsOversizedToolContinuationBeforeProvider(t *testing.T) {
	ctx := context.Background()
	g := genkit.Init(ctx)
	calls := 0
	genkit.DefineModelAction(g, defaultModelName, &ai.ModelOptions{Supports: &ai.ModelSupports{Tools: true, Multiturn: true, SystemRole: true}}, func(context.Context, *ai.ModelRequest, any, ai.ModelStreamCallback) (*ai.ModelResponse, error) {
		calls++
		return &ai.ModelResponse{
			Message:      ai.NewModelMessage(ai.NewToolRequestPart(&ai.ToolRequest{Name: "large_result", Ref: "result", Input: map[string]any{}})),
			Usage:        &ai.GenerationUsage{TotalTokens: -1}, // Invalid usage must not interrupt tool execution.
			FinishReason: ai.FinishReasonStop,
		}, nil
	})
	tool := genkit.DefineTool(g, "large_result", "Return synthetic history.", func(*ai.ToolContext, struct{}) (string, error) { return strings.Repeat("x", 256<<10), nil })
	rt := GenkitRuntime{g: g, modelName: defaultModelName, available: true, workoutDraftTool: tool}
	expectModelDeltas(t, defaultModelName, 1, 0, 0)
	_, err := rt.StreamChat(ctx, "read history", nil, func(string) error { return nil })
	require.ErrorIs(t, err, errGenerationBudget)
	require.Equal(t, 1, calls)
}
