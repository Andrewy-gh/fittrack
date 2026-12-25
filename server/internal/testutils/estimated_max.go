package testutils

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/require"
)

// EstimatedMaxCase is one exercise in one workout, with the estimated max in
// pounds that every implementation must give. Values are rounded to cents.
type EstimatedMaxCase struct {
	Name string `json:"name"`
	Sets []struct {
		Weight  *float64 `json:"weight"`
		Reps    int      `json:"reps"`
		SetType string   `json:"setType"`
	} `json:"sets"`
	Best    float64 `json:"best"`
	Average float64 `json:"average"`
}

// EstimatedMaxCases reads the cases shared with the client's estimated-max test.
// The formula is written separately in SQL, Go and TypeScript.
func EstimatedMaxCases(t *testing.T) []EstimatedMaxCase {
	t.Helper()
	contents, err := os.ReadFile("../../../client/src/features/exercises/__fixtures__/estimated-max.json")
	require.NoError(t, err)
	var cases []EstimatedMaxCase
	require.NoError(t, json.Unmarshal(contents, &cases))
	require.NotEmpty(t, cases)
	return cases
}
