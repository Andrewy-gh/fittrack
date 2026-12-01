package workout

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
)

// DateIntentFromStorage projects internal date provenance without exposing storage columns.
func DateIntentFromStorage(kind pgtype.Text, day pgtype.Date) *DateIntent {
	if !kind.Valid {
		return nil
	}
	intent := &DateIntent{Kind: kind.String}
	if day.Valid {
		value := day.Time.Format("2006-01-02")
		intent.Date = &value
	}
	return intent
}

// UnmarshalJSON preserves absent versus explicit null while retaining strict field decoding.
func (request *UpdateWorkoutRequest) UnmarshalJSON(data []byte) error {
	type plain UpdateWorkoutRequest
	var decoded plain
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&decoded); err != nil {
		return err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return err
	}
	*request = UpdateWorkoutRequest(decoded)
	for name := range fields {
		if strings.EqualFold(name, "dateIntent") {
			request.DateIntentPresent = true
			break
		}
	}
	return nil
}
