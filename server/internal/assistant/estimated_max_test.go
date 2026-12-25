package assistant

import (
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/testutils"
	"github.com/stretchr/testify/require"
)

func TestProgressEstimatedMaxMatchesSharedCases(t *testing.T) {
	for _, tc := range testutils.EstimatedMaxCases(t) {
		t.Run(tc.Name, func(t *testing.T) {
			var sets []loggedSet
			for _, set := range tc.Sets {
				sets = append(sets, loggedSet{Weight: set.Weight, Reps: int32(set.Reps), Type: set.SetType})
			}
			out := data{}
			describeProgress(out, []session{{Sets: sets}}, Target{})
			require.Contains(t, out, "estimatedMax")
			// Assistants are given one decimal place.
			require.InDelta(t, tc.Best, out["estimatedMax"].(data)["epleyLb"], 0.055)
		})
	}
}
