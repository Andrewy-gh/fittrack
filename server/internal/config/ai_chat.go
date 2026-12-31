package config

import (
	"os"
	"strings"
)

const (
	// DefaultGeminiModel is used when GEMINI_MODEL is blank.
	DefaultGeminiModel = "googleai/gemini-2.5-flash"
	// LunaModel is the recognized Luna primary model selector.
	LunaModel = "openai/gpt-6-luna"
)

// ContextBudget is FitTrack's conservative byte envelope, not a provider token count.
type ContextBudget struct{ Envelope, OutputReserve, ToolGrowthReserve int }

func ChatContextBudget(model string) (ContextBudget, bool) {
	switch model {
	case DefaultGeminiModel:
		return ContextBudget{256 << 10, 32 << 10, 32 << 10}, true
	case LunaModel:
		return ContextBudget{128 << 10, 32 << 10, 32 << 10}, true
	default:
		return ContextBudget{}, false
	}
}

// AIChat contains normalized application-owned model selection. Provider credentials
// remain with their provider integrations and are never stored here.
type AIChat struct {
	geminiModel      string
	primaryModel     string
	geminiFallback   bool
	GenerationPaused bool
}

// LoadAIChat parses model selection at the point a runtime is constructed.
// Preserve explicit model names so runtime admission rejects unprofiled models.
func LoadAIChat() AIChat {
	gemini := strings.TrimSpace(os.Getenv("GEMINI_MODEL"))
	if gemini == "" {
		gemini = DefaultGeminiModel
	}
	primary := strings.TrimSpace(os.Getenv("AI_CHAT_PRIMARY_MODEL"))
	if primary == "" {
		primary = gemini
	}
	return AIChat{
		geminiModel:      gemini,
		primaryModel:     primary,
		geminiFallback:   os.Getenv("AI_CHAT_FALLBACK") == "gemini",
		GenerationPaused: getEnvBool("AI_CHAT_GENERATION_PAUSED", false),
	}
}

// GeminiModel returns the configured Gemini model independently of the primary.
func (c AIChat) GeminiModel() string {
	if c.geminiModel == "" {
		return DefaultGeminiModel
	}
	return c.geminiModel
}

// PrimaryModel returns the selected runtime model.
func (c AIChat) PrimaryModel() string {
	if c.primaryModel == "" {
		return c.GeminiModel()
	}
	return c.primaryModel
}

// GeminiFallback reports whether the exact fallback selector is enabled.
func (c AIChat) GeminiFallback() bool { return c.geminiFallback }

// AIChatTraceEnabled evaluates the operational toggle at each call. Unknown
// values are disabled, as before, rather than being startup failures.
func AIChatTraceEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("AI_CHAT_TRACE_LOGS"))) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}
