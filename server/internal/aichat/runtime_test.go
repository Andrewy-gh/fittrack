package aichat

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"log/slog"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/Andrewy-gh/fittrack/server/internal/config"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/core/api"
	"github.com/firebase/genkit/go/genkit"
)

func TestConfiguredAPIKeyEnvVar(t *testing.T) {
	tests := []struct {
		name      string
		geminiKey string
		googleKey string
		want      string
	}{
		{
			name:      "prefers gemini key to match googlegenai plugin precedence",
			geminiKey: "gemini-key",
			googleKey: "google-key",
			want:      geminiAPIKeyEnvVar,
		},
		{
			name:      "accepts google api key",
			googleKey: "google-key",
			want:      googleAPIKeyEnvVar,
		},
		{
			name:      "whitespace gemini falls back to google",
			geminiKey: "  ", googleKey: "synthetic", want: googleAPIKeyEnvVar,
		},
		{
			name:      "whitespace keys are absent",
			geminiKey: "  ", googleKey: "\t", want: "",
		},
		{
			name: "reports no configured key",
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv(geminiAPIKeyEnvVar, tt.geminiKey)
			t.Setenv(googleAPIKeyEnvVar, tt.googleKey)

			if got := configuredAPIKeyEnvVar(); got != tt.want {
				t.Fatalf("configuredAPIKeyEnvVar() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestRuntimeModelSelectionWithoutCredentials(t *testing.T) {
	for _, tc := range []struct{ name, primary, fallback, gemini, want string }{
		{"default", "", "", "", defaultModelName},
		{"override", "unknown", "gemini", " custom/model ", "unknown"},
		{"luna", " openai/gpt-6-luna ", "gemini", "custom/model", lunaModel},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("GEMINI_API_KEY", "")
			t.Setenv("GOOGLE_API_KEY", "")
			t.Setenv("OPENAI_API_KEY", "")
			t.Setenv("GEMINI_MODEL", tc.gemini)
			t.Setenv("AI_CHAT_PRIMARY_MODEL", tc.primary)
			t.Setenv("AI_CHAT_FALLBACK", tc.fallback)
			runtime := NewGenkitRuntime(context.Background(), nil, config.LoadAIChat())
			if runtime.ModelName() != tc.want || runtime.Available() {
				t.Fatalf("unexpected model or availability: %q %v", runtime.ModelName(), runtime.Available())
			}
		})
	}
}

func TestNewGenkitRuntimeReturnsUnavailableWithoutGoogleAPIKey(t *testing.T) {
	t.Setenv(googleAPIKeyEnvVar, "")
	t.Setenv(geminiAPIKeyEnvVar, "")
	t.Setenv("AI_CHAT_PRIMARY_MODEL", "")

	runtime := NewGenkitRuntime(context.Background(), nil, config.LoadAIChat())

	if runtime == nil {
		t.Fatal("NewGenkitRuntime() returned nil")
	}
	if runtime.Available() {
		t.Fatal("NewGenkitRuntime() should leave runtime unavailable without a configured key")
	}
}

func TestNewGenkitRuntimeSkipsAvailabilityWhenGenkitPanics(t *testing.T) {
	t.Setenv(geminiAPIKeyEnvVar, "configured")
	t.Setenv(googleAPIKeyEnvVar, "")
	t.Setenv("AI_CHAT_PRIMARY_MODEL", "")

	original := genkitInit
	genkitInit = func(context.Context, ...genkit.GenkitOption) *genkit.Genkit {
		panic("boom")
	}
	t.Cleanup(func() {
		genkitInit = original
	})

	runtime := NewGenkitRuntime(context.Background(), nil, config.LoadAIChat())

	if runtime == nil {
		t.Fatal("NewGenkitRuntime() returned nil")
	}
	if runtime.Available() {
		t.Fatal("NewGenkitRuntime() should leave runtime unavailable after init panic")
	}
	if runtime.g != nil {
		t.Fatal("NewGenkitRuntime() should not retain a genkit instance after init panic")
	}
	if runtime.workoutDraftTool != nil {
		t.Fatal("NewGenkitRuntime() should not retain a workout draft tool after init panic")
	}
}

func TestNewGenkitRuntimePanicDiagnosticIsProviderNeutralAndSecretFree(t *testing.T) {
	const (
		geminiModel  = defaultModelName
		openAIKey    = "synthetic-openai-secret"
		geminiKey    = "synthetic-gemini-secret"
		panicMarker  = "synthetic-panic-secret"
		panicWarn    = "ai chat runtime initialization skipped after genkit panic"
		fallbackWarn = "ai chat primary unavailable at startup; using configured fallback"
	)
	for _, tc := range []struct {
		name, model    string
		fallback       string
		standbyHealthy bool
		wantModel      string
		wantWarnings   []string
	}{
		{name: "Luna without fallback", model: lunaModel, wantWarnings: []string{panicWarn}},
		{name: "Gemini primary", model: geminiModel, wantWarnings: []string{panicWarn}},
		{name: "healthy configured fallback", model: lunaModel, fallback: "gemini", standbyHealthy: true, wantModel: geminiModel, wantWarnings: []string{panicWarn, fallbackWarn}},
		{name: "configured fallback also panics", model: lunaModel, fallback: "gemini", wantWarnings: []string{panicWarn, panicWarn}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("AI_CHAT_PRIMARY_MODEL", tc.model)
			t.Setenv("GEMINI_MODEL", geminiModel)
			t.Setenv("AI_CHAT_FALLBACK", tc.fallback)
			t.Setenv("OPENAI_API_KEY", openAIKey)
			t.Setenv(geminiAPIKeyEnvVar, geminiKey)
			t.Setenv(googleAPIKeyEnvVar, "")

			originalInit := genkitInit
			primaryAttempt := true
			genkitInit = func(ctx context.Context, _ ...genkit.GenkitOption) *genkit.Genkit {
				if !primaryAttempt && tc.standbyHealthy {
					return genkit.Init(ctx) // Standby initializes with no provider plugins.
				}
				primaryAttempt = false
				panic(panicMarker + ": " + tc.model + " " + openAIKey + " " + geminiKey)
			}
			t.Cleanup(func() { genkitInit = originalInit })
			var logs bytes.Buffer
			originalLogger := slog.Default()
			originalWriter, originalFlags := log.Writer(), log.Flags()
			slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelWarn})))
			t.Cleanup(func() {
				slog.SetDefault(originalLogger)
				log.SetOutput(originalWriter)
				log.SetFlags(originalFlags)
			})

			runtime := NewGenkitRuntime(context.Background(), nil, config.LoadAIChat())
			if runtime.Available() != (tc.wantModel != "") {
				t.Fatalf("runtime availability = %v, want %v", runtime.Available(), tc.wantModel != "")
			}
			if tc.wantModel != "" && runtime.ModelName() != tc.wantModel {
				t.Fatalf("available runtime model = %q, want %q", runtime.ModelName(), tc.wantModel)
			}
			got := strings.TrimSpace(logs.String())
			for _, forbidden := range []string{"openai", "gemini", "google", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", openAIKey, geminiKey, panicMarker} {
				if strings.Contains(strings.ToLower(got), strings.ToLower(forbidden)) {
					t.Errorf("diagnostic contains a provider name, key name or secret %q: %s", forbidden, got)
				}
			}
			lines := strings.Split(got, "\n")
			if len(lines) != len(tc.wantWarnings) {
				t.Fatalf("expected %d startup warnings, got %d: %s", len(tc.wantWarnings), len(lines), got)
			}
			for i, line := range lines {
				var record struct {
					Level   string `json:"level"`
					Message string `json:"msg"`
				}
				if err := json.Unmarshal([]byte(line), &record); err != nil {
					t.Fatalf("invalid diagnostic: %v: %s", err, line)
				}
				if record.Level != "WARN" || record.Message != tc.wantWarnings[i] {
					t.Errorf("want WARN %q, got: %s", tc.wantWarnings[i], line)
				}
			}
		})
	}
}

func TestWorkoutDraftToolNameIsGeminiCompatible(t *testing.T) {
	validToolNamePattern := regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.-]{0,63}$`)

	if !validToolNamePattern.MatchString(workoutDraftToolName) {
		t.Fatalf("workoutDraftToolName = %q, want Gemini-compatible tool name", workoutDraftToolName)
	}
	if strings.Contains(workoutDraftToolName, "/") {
		t.Fatalf("workoutDraftToolName = %q, slash is not allowed in Gemini tool names", workoutDraftToolName)
	}
	if !validToolNamePattern.MatchString(getExerciseStatsToolName) {
		t.Fatalf("getExerciseStatsToolName = %q, want Gemini-compatible tool name", getExerciseStatsToolName)
	}
}

func TestBuildTrainingProfilePromptSectionMovementLimitationsStates(t *testing.T) {
	tests := []struct {
		name    string
		profile *TrainingProfile
		want    string
		notWant string
	}{
		{
			name: "not recorded omits movement limitations",
			profile: &TrainingProfile{
				PrimaryGoal: "hypertrophy",
			},
			want:    "Goal: hypertrophy",
			notWant: "Movement limitations:",
		},
		{
			name: "recorded empty means none",
			profile: &TrainingProfile{
				MovementLimitationsRecorded: true,
			},
			want:    "Movement limitations: none",
			notWant: "none stated",
		},
		{
			name: "recorded values list limitations",
			profile: &TrainingProfile{
				MovementLimitations:         []string{"no overhead pressing", "knee pain"},
				MovementLimitationsRecorded: true,
			},
			want:    "Movement limitations: no overhead pressing, knee pain",
			notWant: "Movement limitations: none",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			section := buildTrainingProfilePromptSection(tt.profile)
			if !strings.Contains(section, tt.want) {
				t.Fatalf("profile section missing %q\nsection=%s", tt.want, section)
			}
			if strings.Contains(section, tt.notWant) {
				t.Fatalf("profile section contains %q\nsection=%s", tt.notWant, section)
			}
		})
	}
}

func TestIsEmptyChatModelResponse(t *testing.T) {
	cases := []struct {
		name         string
		resp         *ai.ModelResponse
		streamedText string
		want         bool
	}{
		{
			name: "nil response",
			resp: nil,
			want: true,
		},
		{
			name: "empty candidate with no tool calls",
			resp: &ai.ModelResponse{Request: &ai.ModelRequest{}},
			want: true,
		},
		{
			name: "final text present",
			resp: &ai.ModelResponse{
				Request: &ai.ModelRequest{},
				Message: ai.NewModelMessage(ai.NewTextPart("Do you have any injuries?")),
			},
			want: false,
		},
		{
			name:         "streamed text only",
			resp:         &ai.ModelResponse{Request: &ai.ModelRequest{}},
			streamedText: "partial answer",
			want:         false,
		},
		{
			name: "tool call in history without text",
			resp: &ai.ModelResponse{
				Request: &ai.ModelRequest{
					Messages: []*ai.Message{
						ai.NewModelMessage(ai.NewToolRequestPart(&ai.ToolRequest{Name: getWorkoutsToolName})),
					},
				},
				Message: ai.NewModelMessage(ai.NewTextPart("")),
			},
			want: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isEmptyChatModelResponse(tc.resp, tc.streamedText); got != tc.want {
				t.Fatalf("isEmptyChatModelResponse() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestChatToolsOmitsDataToolWhenReaderNil(t *testing.T) {
	draft := fakeTool{name: workoutDraftToolName}
	workouts := fakeTool{name: getWorkoutsToolName}
	stats := fakeTool{name: getExerciseStatsToolName}
	profile := fakeTool{name: updateTrainingProfileToolName}

	withData := (&GenkitRuntime{workoutDraftTool: draft, getWorkoutsTool: workouts, getExerciseStatsTool: stats, updateProfileTool: profile}).chatTools()
	if len(withData) != 4 ||
		withData[0].Name() != workoutDraftToolName ||
		withData[1].Name() != getWorkoutsToolName ||
		withData[2].Name() != getExerciseStatsToolName ||
		withData[3].Name() != updateTrainingProfileToolName {
		t.Fatalf("chatTools() with data = %#v, want draft then workout data then exercise stats then profile update", withData)
	}

	withoutData := (&GenkitRuntime{workoutDraftTool: draft}).chatTools()
	if len(withoutData) != 1 || withoutData[0].Name() != workoutDraftToolName {
		t.Fatalf("chatTools() without data = %#v, want only draft tool", withoutData)
	}
}

type fakeTool struct {
	name string
}

func (f fakeTool) Name() string { return f.name }

func (f fakeTool) Definition() *ai.ToolDefinition { return &ai.ToolDefinition{Name: f.name} }

func (f fakeTool) RunRaw(context.Context, any) (any, error) { return nil, nil }

func (f fakeTool) RunRawMultipart(context.Context, any) (*ai.MultipartToolResponse, error) {
	return &ai.MultipartToolResponse{}, nil
}

func (f fakeTool) Respond(*ai.Part, any, *ai.RespondOptions) *ai.Part { return nil }

func (f fakeTool) Restart(*ai.Part, *ai.RestartOptions) *ai.Part { return nil }

func (f fakeTool) Register(api.Registry) {}

type contextReadBarrier struct {
	stubChatDataReader
	started     chan string
	snapshotErr error
	profileErr  error
}

func (r *contextReadBarrier) TrainingSnapshot(ctx context.Context, owner string) (*TrainingSnapshot, error) {
	r.started <- "snapshot:" + owner
	<-ctx.Done()
	return r.snapshot, r.snapshotErr
}
func (r *contextReadBarrier) TrainingProfile(ctx context.Context, owner string) (*TrainingProfile, error) {
	r.started <- "profile:" + owner
	<-ctx.Done()
	return r.profile, r.profileErr
}

func TestTrainingContextOverlapsOptionalReads(t *testing.T) {
	for _, failed := range []string{"none", "snapshot", "profile"} {
		t.Run(failed, func(t *testing.T) {
			reader := &contextReadBarrier{
				stubChatDataReader: stubChatDataReader{snapshot: &TrainingSnapshot{WorkoutsLast30D: 3}, profile: &TrainingProfile{PrimaryGoal: "strength"}},
				started:            make(chan string, 2),
			}
			if failed == "snapshot" {
				reader.snapshotErr = errors.New("snapshot unavailable")
			}
			if failed == "profile" {
				reader.profileErr = errors.New("profile unavailable")
			}

			// Anonymous requests must never start either read.
			if snapshot, profile := trainingContextForChat(context.Background(), reader); snapshot != nil || profile != nil || len(reader.started) != 0 {
				t.Fatal("anonymous request loaded training data")
			}
			ctx, cancel := context.WithTimeout(user.WithContext(context.Background(), "owner"), 2*time.Second)
			defer cancel()
			done := make(chan struct{})
			var snapshot *TrainingSnapshot
			var profile *TrainingProfile
			go func() { snapshot, profile = trainingContextForChat(ctx, reader); close(done) }()
			seen := map[string]bool{}
			for range 2 {
				select {
				case name := <-reader.started:
					seen[name] = true
				case <-ctx.Done():
					<-done
					t.Fatal("both prompt inputs must start before either finishes")
				}
			}
			cancel()
			<-done
			if !seen["snapshot:owner"] || !seen["profile:owner"] {
				t.Fatal("wrong authenticated owner")
			}
			if (snapshot == nil) != (failed == "snapshot") || (profile == nil) != (failed == "profile") {
				t.Fatalf("optional results: snapshot=%v profile=%v", snapshot, profile)
			}
		})
	}
}
