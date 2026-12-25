package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/genkit"
	"github.com/firebase/genkit/go/plugins/googlegenai"

	"github.com/Andrewy-gh/fittrack/server/cmd/internal/localenv"
	"github.com/Andrewy-gh/fittrack/server/internal/config"
)

const (
	geminiAPIKeyEnvVar = "GEMINI_API_KEY"
	googleAPIKeyEnvVar = "GOOGLE_API_KEY"
	defaultGeminiModel = config.DefaultGeminiModel
	smokePrompt        = "Reply with one short sentence confirming the FitTrack Genkit smoke test is working."
	smokeTimeout       = 20 * time.Second
)

func main() {
	if err := localenv.Load(); err != nil {
		fmt.Fprintf(os.Stderr, "failed to load local env files: %v\n", err)
		os.Exit(1)
	}

	if configuredAPIKeyEnvVar() == "" {
		fmt.Fprintf(os.Stderr, "%s or %s must be set. Put one in your shell or in server/.env or server/setenv.sh.\n", geminiAPIKeyEnvVar, googleAPIKeyEnvVar)
		os.Exit(1)
	}

	modelName := config.LoadAIChat().GeminiModel()

	ctx, cancel := context.WithTimeout(context.Background(), smokeTimeout)
	defer cancel()
	g := genkit.Init(ctx,
		genkit.WithPlugins(&googlegenai.GoogleAI{}),
		genkit.WithDefaultModel(modelName),
	)

	resp, err := genkit.Generate(ctx, g,
		ai.WithMessages(ai.NewUserMessage(ai.NewTextPart(smokePrompt))),
		ai.WithModelName(modelName),
	)
	if err != nil {
		fmt.Fprintln(os.Stderr, formatRunError(err, modelName))
		os.Exit(1)
	}

	text := formatResponse(resp.Text())
	if text == "" {
		fmt.Fprintln(os.Stderr, "genkit gemini smoke test returned an empty response")
		os.Exit(1)
	}

	fmt.Println(text)
}

func formatResponse(text string) string {
	const maxLen = 160

	cleaned := strings.Join(strings.Fields(text), " ")
	if len(cleaned) <= maxLen {
		return cleaned
	}

	cut := maxLen - len("...")
	for !utf8.RuneStart(cleaned[cut]) {
		cut--
	}
	return strings.TrimSpace(cleaned[:cut]) + "..."
}

func configuredAPIKeyEnvVar() string {
	if strings.TrimSpace(os.Getenv(geminiAPIKeyEnvVar)) != "" {
		return geminiAPIKeyEnvVar
	}
	if strings.TrimSpace(os.Getenv(googleAPIKeyEnvVar)) != "" {
		return googleAPIKeyEnvVar
	}
	return ""
}

func formatRunError(err error, modelName string) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return fmt.Sprintf("genkit gemini smoke test timed out after %s for model %s. Check network access to Gemini and try again.", smokeTimeout, modelName)
	}

	raw := strings.TrimSpace(err.Error())
	if isQuotaOr429Error(raw) {
		return quotaOr429ErrorMessage(raw, modelName)
	}

	return fmt.Sprintf("genkit gemini smoke test failed for model %s: %s", modelName, raw)
}

func isQuotaOr429Error(raw string) bool {
	lower := strings.ToLower(raw)
	return strings.Contains(lower, "error 429") ||
		strings.Contains(lower, "resource_exhausted") ||
		strings.Contains(lower, "quota exceeded")
}

func quotaOr429ErrorMessage(raw string, modelName string) string {
	lines := []string{
		fmt.Sprintf("genkit gemini smoke test failed for model %s.", modelName),
		"",
		"Google accepted the API key, but rejected the request with a quota or project-tier error (HTTP 429 / RESOURCE_EXHAUSTED).",
		"",
		"Next checks:",
		"- In Google AI Studio, confirm this API key belongs to the project you intended to use.",
		"- Verify billing/tier for that project. Free-tier projects can return quota limit 0 for some models.",
		"- Verify the selected model is available to that project and region.",
	}

	if modelName != defaultGeminiModel {
		lines = append(lines, fmt.Sprintf("- Retry with the default smoke-test model: `$env:GEMINI_MODEL=\"%s\"; go run ./cmd/gemini-smoke`", defaultGeminiModel))
	} else {
		lines = append(lines, "- Retry the same command after checking the project's Gemini API quotas in AI Studio.")
	}

	lines = append(lines,
		"",
		"Raw error:",
		fmt.Sprintf("- %s", raw),
	)

	return strings.Join(lines, "\n")
}
