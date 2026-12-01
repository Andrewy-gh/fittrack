package aichat

import (
	"context"
	"strings"
	"testing"

	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/genkit"
	"github.com/stretchr/testify/require"
)

func TestStreamChatRejectsOversizedToolContinuationBeforeProvider(t *testing.T) {
	ctx := context.Background()
	g := genkit.Init(ctx)
	calls := 0
	genkit.DefineModel(g, defaultModelName, &ai.ModelOptions{Supports: &ai.ModelSupports{Tools: true, Multiturn: true, SystemRole: true}}, func(context.Context, *ai.ModelRequest, ai.ModelStreamCallback) (*ai.ModelResponse, error) {
		calls++
		return &ai.ModelResponse{Message: ai.NewModelMessage(ai.NewToolRequestPart(&ai.ToolRequest{Name: "large_result", Ref: "result", Input: map[string]any{}})), FinishReason: ai.FinishReasonStop}, nil
	})
	tool := genkit.DefineTool(g, "large_result", "Return synthetic history.", func(*ai.ToolContext, struct{}) (string, error) { return strings.Repeat("x", 256<<10), nil })
	rt := GenkitRuntime{g: g, modelName: defaultModelName, available: true, workoutDraftTool: tool}
	_, err := rt.StreamChat(ctx, "read history", nil, func(string) error { return nil })
	require.ErrorContains(t, err, "generation exceeded the model context budget")
	require.Equal(t, 1, calls)
}
