package aichat

import (
	"bytes"
	"encoding/json"
	"flag"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat/streamevent"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/stretchr/testify/require"
)

var updateSSEContract = flag.Bool("update-sse-contract", false, "regenerate the chat client's SSE fixture")

func TestSSEContract(t *testing.T) {
	id := streamevent.Identity{ConversationID: 41, RunID: 51, MessageID: 61}
	const model = "synthetic-model"
	start := streamevent.Start(id, "synthetic-request", model, 0)
	resume := streamevent.Start(id, "synthetic-resume", model, 3)
	completed, ok := streamevent.ParseDoneStatus(statusCompleted)
	require.True(t, ok)
	stopped, ok := streamevent.ParseDoneStatus(statusStopped)
	require.True(t, ok)

	focus := "pull"
	draft := &workout.CreateWorkoutRequest{
		WorkoutFocus: &focus,
		Date:         "2026-04-20T12:00:00Z",
		Exercises:    []workout.ExerciseInput{{Name: "Goblet Squat", Sets: []workout.SetInput{{Reps: 10, SetType: "working"}}}},
	}
	streams := map[string][]streamevent.Event{
		"completed": {start, streamevent.Delta("Here\nyou go", 1), streamevent.Done(id, completed, model, "Here\nyou go", 1, draft)},
		"stopped":   {resume, streamevent.Done(id, stopped, model, "", 3, nil)},
		"failed":    {start, streamevent.Error(id, "failed to generate ai chat response")},
		// A disconnected stream awaiting recovery has no terminal event.
		"interrupted": {start, streamevent.Delta("partial", 1)},
	}
	raw := make(map[string]string)
	for name, events := range streams {
		recorder := httptest.NewRecorder()
		writer := newSSEWriter(recorder)
		for _, event := range events {
			require.NoError(t, writer.write(event))
		}
		raw[name] = recorder.Body.String()
	}
	data, err := json.MarshalIndent(raw, "", "  ")
	require.NoError(t, err)
	data = append(data, '\n')

	path := "../../../client/src/features/chat/api/__fixtures__/aichat-sse-contract.json"
	if *updateSSEContract {
		require.NoError(t, os.MkdirAll(filepath.Dir(path), 0755))
		require.NoError(t, os.WriteFile(path, data, 0644))
		return
	}
	got, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatal("missing or stale SSE fixture: from server/, run go test ./internal/aichat -run '^TestSSEContract$' -update-sse-contract")
	}
}
