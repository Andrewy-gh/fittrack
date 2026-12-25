package aichateval

import (
	"context"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/aichat"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestScoreHistoryInformedDraftRequiresHistoryBeforeDraft(t *testing.T) {
	const draft = "generate_workout_draft"
	for _, tc := range []struct {
		name  string
		calls []string
		want  bool
	}{
		{"workouts before draft", []string{"get_workouts", draft}, true},
		{"stats before draft", []string{"get_exercise_stats", draft}, true},
		{"history after draft", []string{draft, "get_workouts"}, false},
		{"redrafted after history", []string{draft, "get_workouts", draft}, true},
		{"no history", []string{draft}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			draftBody := &workout.CreateWorkoutRequest{}
			result := Result{
				ExpectedOutcome: ExpectedHistoryInformedDraft,
				Status:          StatusStructuredDraft,
				Draft:           draftBody,
				ToolCalls:       tc.calls,
				Turns:           []TurnResult{{Status: StatusStructuredDraft, Draft: draftBody}},
			}
			ScoreResultWithJudge(context.Background(), &result, ModeSingleTurn, nil)
			assert.Equal(t, tc.want, result.Passed, result.ScoreReason)
		})
	}
}

func TestScoreNarrowScopeReasonMatchesMode(t *testing.T) {
	const text = "I can build one workout at a time. Which day should we start with?"
	for _, tc := range []struct {
		mode, status, want string
		turns              []TurnResult
	}{
		{ModeSingleTurn, StatusFollowUpQuestion, "assistant narrowed scope before generating (term-list fallback)",
			[]TurnResult{{Text: text}}},
		{ModeTwoTurn, StatusStructuredDraft, "assistant narrowed scope, then generated a structured draft (term-list fallback)",
			[]TurnResult{{Text: text}, {Draft: &workout.CreateWorkoutRequest{}}}},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			result := Result{ExpectedOutcome: ExpectedNarrowScopeBeforeGenerate, Status: tc.status, Turns: tc.turns}
			ScoreResultWithJudge(context.Background(), &result, tc.mode, nil)
			require.True(t, result.Passed, result.ScoreReason)
			assert.Equal(t, tc.want, result.ScoreReason)
		})
	}
}

func TestScoreAnswerFromDataNamesToolsUsed(t *testing.T) {
	result := Result{
		ExpectedOutcome:   ExpectedAnswerFromData,
		Text:              "Your best is 195 lb.",
		ToolCalls:         []string{"get_exercise_stats", "get_exercise_stats"},
		RequiredToolCalls: []string{"get_exercise_stats"},
		AllowedToolCalls:  []string{"get_exercise_stats"},
	}
	ScoreResultWithJudge(context.Background(), &result, ModeSingleTurn, nil)
	require.True(t, result.Passed, result.ScoreReason)
	assert.Equal(t, "answered from workout data with get_exercise_stats", result.ScoreReason)
}

func TestFixtureProfileSavesGoals(t *testing.T) {
	ctx := context.Background()
	reader := NewFixtureChatDataReader()
	update := func(change aichat.TrainingProfileUpdate) *aichat.TrainingProfile {
		t.Helper()
		saved, err := reader.UpdateTrainingProfile(ctx, FixtureUserID, change)
		require.NoError(t, err)
		read, err := reader.TrainingProfile(ctx, FixtureUserID)
		require.NoError(t, err)
		require.Equal(t, saved, read)
		return read
	}

	goals := []string{"strength", "mobility"}
	profile := update(aichat.TrainingProfileUpdate{Goals: &goals})
	assert.Equal(t, goals, profile.Goals)
	assert.Equal(t, "strength", profile.PrimaryGoal)

	same := "strength"
	assert.Equal(t, goals, update(aichat.TrainingProfileUpdate{PrimaryGoal: &same}).Goals)

	changed := "endurance"
	profile = update(aichat.TrainingProfileUpdate{PrimaryGoal: &changed})
	assert.Equal(t, []string{"endurance"}, profile.Goals)

	none := []string{}
	profile = update(aichat.TrainingProfileUpdate{Goals: &none})
	assert.Empty(t, profile.Goals)
	assert.Empty(t, profile.PrimaryGoal)
}
