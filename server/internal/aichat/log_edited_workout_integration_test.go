package aichat

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/Andrewy-gh/fittrack/server/internal/workout"
	"github.com/stretchr/testify/require"
)

func TestLogEditedChatWorkout(t *testing.T) {
	if testing.Short() {
		t.Skip("requires isolated PostgreSQL")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	ctx := context.Background()
	const owner, other = "chat-edited-workout-owner", "chat-edited-workout-other"
	seedAIChatRepositoryTestUser(t, pool, owner)
	seedAIChatRepositoryTestUser(t, pool, other)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries, pool)
	service := NewService(logger, nil, nil, repo, workout.NewTxSaver(logger, exercise.NewRepository(logger, queries, pool)))

	conversation, err := repo.CreateConversation(ctx, owner)
	require.NoError(t, err)
	prepared, err := repo.PrepareMessageStream(ctx, conversation.ID, owner, "Plan a pull day.", defaultModelName, "req-log-edited-workout")
	require.NoError(t, err)

	original := &workout.CreateWorkoutRequest{
		Date: "2026-04-22T12:00:00Z",
		Exercises: []workout.ExerciseInput{{
			Name: "Barbell Curl",
			Sets: []workout.SetInput{{Reps: 8, SetType: "working"}},
		}},
	}
	_, run, err := repo.CompleteRun(ctx, prepared, workoutDraftSummaryMessage, original, time.Now())
	require.NoError(t, err)
	require.NotNil(t, run)

	edited := &workout.CreateWorkoutRequest{
		Date: original.Date,
		Exercises: []workout.ExerciseInput{{
			Name: "Barbell Curl",
			Sets: []workout.SetInput{{Reps: 8, SetType: "working", Weight: new(45.0)}},
		}},
	}
	input := SaveEditedWorkoutDraftInput{SourceRunID: &run.ID, Workout: edited}
	_, err = service.SaveEditedWorkoutDraft(user.WithContext(ctx, other), conversation.ID, input)
	require.Error(t, err)
	_, err = service.SaveEditedWorkoutDraft(user.WithContext(ctx, owner), conversation.ID, SaveEditedWorkoutDraftInput{SourceRunID: new(run.ID + 1), Workout: edited})
	require.ErrorIs(t, err, ErrLatestWorkoutDraftSuperseded)
	var count int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM workout WHERE user_id IN ($1, $2)`, owner, other).Scan(&count))
	require.Zero(t, count)

	saved, err := service.SaveEditedWorkoutDraft(user.WithContext(ctx, owner), conversation.ID, input)
	require.NoError(t, err)
	require.Greater(t, saved.WorkoutID, int32(0))
	require.False(t, saved.AlreadyLogged)

	// Another form submitted different edits after the first save. The
	// response identifies the existing workout without claiming to save them.
	edited.Exercises[0].Sets[0].Weight = new(60.0)
	replayed, err := service.SaveEditedWorkoutDraft(user.WithContext(ctx, owner), conversation.ID, input)
	require.NoError(t, err)
	require.True(t, replayed.AlreadyLogged)
	require.Equal(t, saved.WorkoutID, replayed.WorkoutID)
	latest, err := repo.GetConversation(ctx, conversation.ID, owner)
	require.NoError(t, err)
	require.Equal(t, &saved.WorkoutID, latest.LatestWorkoutDraftStatus.SavedWorkoutID)
	require.Nil(t, latest.LatestWorkoutDraft.Exercises[0].Sets[0].Weight)
	var weight float64
	require.NoError(t, pool.QueryRow(ctx, `SELECT weight::float8 FROM "set" WHERE workout_id=$1 AND user_id=$2`, saved.WorkoutID, owner).Scan(&weight))
	require.Equal(t, 45.0, weight)
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM workout WHERE user_id=$1`, owner).Scan(&count))
	require.Equal(t, 1, count)
}
