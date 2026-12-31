package aichat

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/firebase/genkit/go/ai"
	"github.com/firebase/genkit/go/genkit"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
)

// Snapshot before generation. The process-wide counters persist across tests.
func expectModelDeltas(t *testing.T, model string, attempts, withUsage, tokens int) {
	t.Helper()
	check := func(vec *prometheus.CounterVec, want int) {
		if count := testutil.CollectAndCount(vec); count != 2 {
			t.Fatalf("expected both configured model series, got %d", count)
		}
		counter := vec.WithLabelValues(model)
		before := testutil.ToFloat64(counter)
		t.Cleanup(func() {
			if got := testutil.ToFloat64(counter) - before; got != float64(want) {
				t.Errorf("%s %s delta = %v, want %d", model, counter.Desc(), got, want)
			}
		})
	}
	check(aiChatModelAttemptsTotal, attempts)
	check(aiChatModelAttemptsWithUsageTotal, withUsage)
	check(aiChatModelReportedTokensTotal, tokens)
}

func TestLunaProviderSwitch(t *testing.T) {
	const textEvent = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\n"
	const completion = `data: {"type":"response.completed","response":{"status":"completed","model":"provider-alias","usage":{"total_tokens":19},"output":[{"type":"message","content":[{"type":"output_text","text":"Hello"}]}]}}` + "\n\n"
	const emptyCompletion = `data: {"type":"response.completed","response":{"usage":{"total_tokens":7},"output":[]}}` + "\n\n"
	const toolEvent = `data: {"type":"response.completed","response":{"status":"completed","usage":{"total_tokens":23},"output":[{"type":"function_call","call_id":"call_one","name":"generate_workout_draft","arguments":"{\"sessionDuration\":30,\"workoutFocus\":\"full body\",\"equipment\":\"bodyweight\",\"injuries\":\"none\"}"}]}}` + "\n\n"
	for _, tc := range []struct {
		name               string
		status             int
		stream             string
		wantModel, visible string
		failFallback       bool
	}{
		{"primary success", 200, textEvent + completion, lunaModel, "Hello", false},
		{"tool started then unavailable", 200, toolEvent, "", "", false},
		{"user cancellation", 0, "", "", "", false},
		{"first response timeout", -1, "", defaultModelName, "", false},
		{"empty completion", 200, emptyCompletion, defaultModelName, "", false},
		{"unavailable", 503, "", defaultModelName, "", false},
		{"rate limited", 429, "", defaultModelName, "", false},
		{"truncated denial", 403, "broken body", "", "", false},
		{"truncated event", 200, "data: {\"type\":\n\n", defaultModelName, "", false},
		{"empty standby", 503, "empty standby", "", "", false},
		{"access denied", 403, "", "", "", false},
		{"both unavailable", 503, "", "", "", true},
		{"disconnect after text", 200, textEvent, "", "Hello", false},
		{"disconnect before text", 200, "", defaultModelName, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			t.Setenv("OPENAI_API_KEY", "sample")
			t.Setenv("AI_CHAT_PRIMARY_MODEL", lunaModel)

			requests := 0
			old := http.DefaultClient.Transport
			http.DefaultClient.Transport = responseTransport(func(req *http.Request) (*http.Response, error) {
				requests++
				if req.URL.Path != "/v1/responses" {
					t.Fatalf("unexpected path %s", req.URL.Path)
				}
				header := http.Header{}
				body := tc.stream
				status := tc.status
				if status == 0 {
					cancel()
					return nil, context.Canceled
				}
				if status == -1 {
					<-req.Context().Done()
					return nil, req.Context().Err()
				}
				if tc.stream == toolEvent && requests > 1 {
					status = 503
				}
				if status == 200 {
					header.Set("Content-Type", "text/event-stream")
				} else {
					header.Set("Content-Type", "application/json")
					body = `{"error":{"message":"test failure"}}`
				}
				var reader io.Reader = strings.NewReader(body)
				if tc.stream == "broken body" {
					reader = iotest.ErrReader(io.ErrUnexpectedEOF)
				}
				return &http.Response{StatusCode: status, Header: header, Body: io.NopCloser(reader), Request: req}, nil
			})
			defer func() { http.DefaultClient.Transport = old }()
			primary := newModelRuntime(ctx, nil, lunaModel)
			if primary.firstResponseTimeout != 20*time.Second {
				t.Fatalf("first response timeout = %v, want 20s", primary.firstResponseTimeout)
			}
			if tc.status == -1 {
				primary.firstResponseTimeout = 50 * time.Millisecond
			}
			standbyCalls := 0
			g := genkit.Init(ctx)
			genkit.DefineModelAction(g, defaultModelName, &ai.ModelOptions{Supports: &ai.ModelSupports{Tools: true, Multiturn: true, SystemRole: true}}, func(ctx context.Context, req *ai.ModelRequest, _ any, cb ai.ModelStreamCallback) (*ai.ModelResponse, error) {
				standbyCalls++
				if tc.stream == "empty standby" {
					return &ai.ModelResponse{Message: ai.NewModelMessage(ai.NewTextPart("")), Usage: &ai.GenerationUsage{TotalTokens: 3}, FinishReason: ai.FinishReasonStop}, nil
				}
				if tc.failFallback {
					return nil, fmt.Errorf("standby unavailable")
				}
				return &ai.ModelResponse{Message: ai.NewModelMessage(ai.NewTextPart("Recovered")), FinishReason: ai.FinishReasonStop}, nil
			})
			primary.fallback = &GenkitRuntime{available: true, modelName: defaultModelName, g: g, workoutDraftTool: defineWorkoutDraftTool(g, defaultModelName)}
			expectedStandby, standbyUsage := 0, 0
			if tc.wantModel == defaultModelName || tc.failFallback {
				expectedStandby = 1
			}
			if tc.stream == "empty standby" {
				expectedStandby = chatEmptyResponseRetryLimit + 1
				standbyUsage = expectedStandby
			}
			expectModelDeltas(t, defaultModelName, expectedStandby, standbyUsage, 3*standbyUsage)
			expectedRequests := 1
			switch tc.stream {
			case textEvent + completion:
				expectModelDeltas(t, lunaModel, 1, 1, 19)
			case toolEvent:
				expectedRequests = 2 // nested draft request fails
				expectModelDeltas(t, lunaModel, 2, 1, 23)
			case emptyCompletion:
				expectModelDeltas(t, lunaModel, 1, 1, 7)
			default:
				expectModelDeltas(t, lunaModel, 1, 0, 0)
			}

			var visible strings.Builder
			done, err := primary.StreamChat(ctx, "hello", nil, func(s string) error { visible.WriteString(s); return nil })
			if (err == nil) != (tc.wantModel != "") || (done != nil && done.Model != tc.wantModel) {
				t.Fatalf("done=%v error=%v", done, err)
			}
			if requests != expectedRequests || standbyCalls != expectedStandby || visible.String() != tc.visible {
				t.Fatalf("primary=%d standby=%d streamed=%q", requests, standbyCalls, visible.String())
			}
		})
	}
}
