package aichat

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/config"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/firebase/genkit/go/ai"
)

var errContextBudget = errors.New("This conversation is too long. Start a new conversation to send your message.")

// Charge escaped UTF-8 bytes plus framing, not an exact provider token count.
// The schema allowance is verified against registered definitions on activation.
const (
	chatToolSchemaReserve = 16 << 10
	requestFramingReserve = 1024
	messageFramingReserve = 128
)

func checkAdmissionEnvelope(ctx context.Context, q *db.Queries, userID, model, prompt string, rows []db.AiChatMessage) error {
	budget, ok := config.ChatContextBudget(model)
	if !ok {
		return ErrRuntimeUnavailable
	}
	reader := repository{queries: q}
	snapshot, err := reader.TrainingSnapshot(ctx, userID)
	if err != nil {
		return err
	}
	profile, err := reader.TrainingProfile(ctx, userID)
	if err != nil {
		return err
	}
	remaining := budget.Envelope - budget.OutputReserve - budget.ToolGrowthReserve - chatToolSchemaReserve - requestFramingReserve
	charge := func(s string) bool {
		if len(s) > remaining {
			return false
		}
		encoded, _ := json.Marshal(s)
		remaining -= len(encoded) + messageFramingReserve
		return remaining >= 0
	}
	if !charge(buildChatSystemPrompt(snapshot, profile, time.Now(), true)) || !charge(prompt) {
		return errContextBudget
	}
	for _, row := range rows {
		if !charge(row.Content) {
			return errContextBudget
		}
	}
	return nil
}

// Check every provider call including tool continuations. This is a generation
// failure, not a pre-admission rejection: the turn has already started.
func requestBudgetGuard(model string) ai.Middleware {
	return ai.MiddlewareFunc(func(context.Context) (*ai.Hooks, error) {
		budget, ok := config.ChatContextBudget(model)
		if !ok {
			return nil, ErrRuntimeUnavailable
		}
		return &ai.Hooks{WrapModel: func(ctx context.Context, p *ai.ModelParams, next ai.ModelNext) (*ai.ModelResponse, error) {
			b, err := json.Marshal(p.Request)
			if err != nil {
				return nil, err
			}
			if len(b) > budget.Envelope-budget.OutputReserve {
				return nil, errors.New("chat generation exceeded the model context budget")
			}
			return next(ctx, p)
		}}, nil
	})
}

func schemasFitAllowance(tools ...ai.Tool) bool {
	var defs []*ai.ToolDefinition
	for _, tool := range tools {
		if tool != nil {
			defs = append(defs, tool.Definition())
		}
	}
	b, err := json.Marshal(defs)
	return err == nil && len(b) <= chatToolSchemaReserve
}
