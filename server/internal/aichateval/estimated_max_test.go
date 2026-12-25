package aichateval

import (
	"context"
	"fmt"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat"
	"github.com/Andrewy-gh/fittrack/server/internal/testutils"
	"github.com/stretchr/testify/require"
)

// The evaluation data must describe a user's best lift the way the app does.
func TestFixtureEstimatedMaxMatchesSharedCases(t *testing.T) {
	for _, tc := range testutils.EstimatedMaxCases(t) {
		t.Run(tc.Name, func(t *testing.T) {
			var sets []string
			for _, set := range tc.Sets {
				// Evaluation data lists only weighted working sets.
				if set.Weight != nil && set.SetType == "working" {
					sets = append(sets, fmt.Sprintf("%vx%d working", *set.Weight, set.Reps))
				}
			}
			reader := &fixtureChatDataReader{userID: FixtureUserID, workouts: []aichat.ChatWorkoutView{
				fixtureWorkout("2026-07-03", "", "", fixtureExercise(tc.Name, sets...)),
			}}
			stats, err := reader.ExerciseStats(context.Background(), FixtureUserID, tc.Name, "all")
			require.NoError(t, err)
			require.NotNil(t, stats.BestE1RM)
			require.InDelta(t, tc.Best, stats.BestE1RM.Weight, 0.005)
		})
	}
}
