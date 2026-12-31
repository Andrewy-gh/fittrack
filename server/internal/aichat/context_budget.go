package aichat

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/Andrewy-gh/fittrack/server/internal/config"
	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/firebase/genkit/go/ai"
)

var errContextBudget = errors.New("This conversation is too long. Start a new conversation to send your message.")

var errGenerationBudget = errors.New("chat generation exceeded the model context budget")

// Both limits bound work after the turn has already spent its prompt.
func isGenerationBudgetFailure(err error) bool {
	return errors.Is(err, errGenerationBudget) || errors.Is(err, ai.ErrMaxTurnsExceeded)
}

// Charge escaped UTF-8 bytes plus framing, not an exact provider token count.
// The schema allowance is verified against registered definitions on activation.
const (
	chatToolSchemaReserve = 16 << 10
	requestFramingReserve = 1024
	messageFramingReserve = 128
)

func checkAdmissionEnvelope(model, systemPrompt, prompt string, rows []db.AiChatMessage) error {
	budget, ok := config.ChatContextBudget(model)
	if !ok {
		return ErrRuntimeUnavailable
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
	if !charge(systemPrompt) || !charge(prompt) {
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
				return nil, errGenerationBudget
			}
			aiChatModelAttemptsTotal.WithLabelValues(model).Inc()
			resp, err := next(ctx, p)
			// WrapModel sees Gemini usage per call, before Genkit aggregates turns.
			// Luna records its own completion event, even for an empty reply.
			if model == defaultModelName && resp != nil && resp.Usage != nil {
				recordModelUsage(model, int64(resp.Usage.TotalTokens))
			}
			return resp, err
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
