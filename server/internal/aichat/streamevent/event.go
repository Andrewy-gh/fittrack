// Package streamevent defines the events that the AI chat SSE writer can send.
package streamevent

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"github.com/Andrewy-gh/fittrack/server/internal/workout"
)

// Event can only be populated by a variant constructor.
type Event struct{ data Payload }

func (e Event) WriteFrame(w io.Writer, id int) error {
	if e.data.Type == "" {
		return errors.New("cannot write an uninitialized stream event")
	}
	body, err := json.Marshal(e.data)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(w, "id: %d\nevent: %s\ndata: %s\n\n", id, e.data.Type, body)
	return err
}

// Payload is the flattened JSON representation used by SSE and OpenAPI.
type Payload struct {
	Type      string `json:"type"`
	Status    string `json:"status,omitempty"`
	RequestID string `json:"request_id,omitempty"`
	Identity
	Model        string                        `json:"model,omitempty"`
	Delta        *string                       `json:"delta,omitempty"`
	Text         string                        `json:"text,omitempty"`
	Message      *string                       `json:"message,omitempty"`
	Sequence     int32                         `json:"sequence,omitempty"`
	WorkoutDraft *workout.CreateWorkoutRequest `json:"workout_draft,omitempty"`
} // @name aichat.StreamEvent

type Identity struct {
	ConversationID int32 `json:"conversation_id,omitempty"`
	RunID          int32 `json:"run_id,omitempty"`
	MessageID      int32 `json:"message_id,omitempty"`
}

func Start(id Identity, requestID, model string, sequence int32) Event {
	return Event{Payload{Type: "start", Identity: id, RequestID: requestID, Model: model, Sequence: sequence}}
}

func Delta(delta string, sequence int32) Event {
	return Event{Payload{Type: "delta", Delta: &delta, Sequence: sequence}}
}

// DoneStatus is absent for a result without persisted status. Only completed
// and stopped runs can supply a status; failed runs use an error frame.
type DoneStatus struct{ value string }

func ParseDoneStatus(status string) (DoneStatus, bool) {
	switch status {
	case "completed", "stopped":
		return DoneStatus{status}, true
	default:
		return DoneStatus{}, false
	}
}

func (s DoneStatus) MarshalText() ([]byte, error) { return []byte(s.value), nil }

func Done(id Identity, status DoneStatus, model, text string, sequence int32, draft *workout.CreateWorkoutRequest) Event {
	return Event{Payload{
		Type: "done", Status: status.value, Identity: id,
		Model: model, Text: text, Sequence: sequence, WorkoutDraft: draft,
	}}
}

func Error(id Identity, message string) Event {
	return Event{Payload{Type: "error", Identity: id, Message: &message}}
}
