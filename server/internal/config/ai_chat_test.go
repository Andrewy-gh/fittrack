package config

import "testing"

func TestLoadAIChatModelSelection(t *testing.T) {
	for _, tc := range []struct {
		name, gemini, primary, fallback, wantGemini, wantPrimary string
		wantFallback                                             bool
	}{
		{"defaults", "", "", "", DefaultGeminiModel, DefaultGeminiModel, false},
		{"blank model", " \t", "other", "GEMINI", DefaultGeminiModel, "other", false},
		{"trim gemini", " custom/model ", "unknown", "gemini", "custom/model", "unknown", true},
		{"luna with fallback", " custom/model ", "  openai/gpt-6-luna ", "gemini", "custom/model", LunaModel, true},
		{"fallback is exact", "", LunaModel, " gemini ", DefaultGeminiModel, LunaModel, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("GEMINI_MODEL", tc.gemini)
			t.Setenv("AI_CHAT_PRIMARY_MODEL", tc.primary)
			t.Setenv("AI_CHAT_FALLBACK", tc.fallback)
			got := LoadAIChat()
			if got.GeminiModel() != tc.wantGemini || got.PrimaryModel() != tc.wantPrimary || got.GeminiFallback() != tc.wantFallback {
				t.Fatalf("unexpected parsed model selection: gemini=%q primary=%q fallback=%v", got.GeminiModel(), got.PrimaryModel(), got.GeminiFallback())
			}
			// A runtime snapshot must not change when later overrides are applied.
			t.Setenv("GEMINI_MODEL", "later")
			if got.GeminiModel() != tc.wantGemini || LoadAIChat().GeminiModel() != "later" {
				t.Fatal("model snapshot or subsequent boundary parse is wrong")
			}
		})
	}
}
