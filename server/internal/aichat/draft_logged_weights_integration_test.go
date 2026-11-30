package aichat

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func TestLoggedWeightsHTTP(t *testing.T) {
	if testing.Short() {
		t.Skip("requires local PostgreSQL")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	const owner, other = "draft-logged-weights-owner", "draft-logged-weights-other"
	seedAIChatRepositoryTestUser(t, pool, owner)
	seedAIChatRepositoryTestUser(t, pool, other)
	now := time.Now().UTC()
	day := func(days int) string { return now.AddDate(0, 0, days).Format(time.DateOnly) }
	row := func(name string, weights ...float64) chatDataExerciseSeed {
		seeds := []chatDataSetSeed{}
		for _, weight := range weights {
			seeds = append(seeds, chatDataSetSeed{weight: new(weight), reps: 8, setType: "working"})
		}
		return chatDataExerciseSeed{name: name, sets: seeds}
	}
	seedAIChatDataWorkout(t, pool, owner, day(-4), "pull", []chatDataExerciseSeed{row("Barbell Curl", 40), row("Dumbbell Bench Press", 35)})
	seedAIChatDataWorkout(t, pool, owner, day(-2), "pull", []chatDataExerciseSeed{row("Barbell Curl", 45, 45), row("Dumbbell Bench Press", 30, 40), row("Dumbbell Lunges", 25), row("Romanian Deadlift", 65)})
	seedAIChatDataWorkout(t, pool, owner, day(0), "pull", []chatDataExerciseSeed{row("Barbell Curl", 65)})
	seedAIChatDataWorkout(t, pool, owner, day(2), "pull", []chatDataExerciseSeed{row("Barbell Curl", 55)})
	seedAIChatDataWorkout(t, pool, owner, day(-95), "pull", []chatDataExerciseSeed{row("Barbell Deadlift", 100)})
	seedAIChatDataWorkout(t, pool, other, day(-1), "pull", []chatDataExerciseSeed{row("Barbell Curl", 90), row("Barbell Full Squat", 100)})
	ctx := context.Background()
	for _, pair := range []struct{ owner, name, id string }{
		{owner, "Barbell Curl", "Barbell_Curl"}, {owner, "Dumbbell Bench Press", "Dumbbell_Bench_Press"},
		{owner, "Romanian Deadlift", "Barbell_Deadlift"},
		{owner, "Barbell Deadlift", "Barbell_Deadlift"}, {other, "Barbell Curl", "Barbell_Curl"},
		{other, "Barbell Full Squat", "Barbell_Full_Squat"},
	} {
		_, err := pool.Exec(ctx, "UPDATE exercise SET catalog_id=$1 WHERE user_id=$2 AND name=$3", pair.id, pair.owner, pair.name)
		require.NoError(t, err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	access := new(mockFeatureAccessService)
	access.On("HasCurrentUserFeatureAccess", mock.Anything, featureKeyAIChatbot).Return(true, nil)
	handler := NewHandler(logger, NewService(logger, access, nil, NewRepository(logger, db.New(pool), pool), nil))
	payload, err := json.Marshal(DraftLoggedWeightsRequest{Date: day(0) + "T00:00:00Z", ExerciseNames: []string{"Barbell Curl", "Barbell Full Squat", "Dumbbell Bench Press", "Dumbbell Lunges", "Romanian Deadlift", "Barbell Deadlift", "barbell curl"}})
	require.NoError(t, err)
	for _, request := range []struct {
		ctx  context.Context
		code int
	}{{user.WithContext(ctx, owner), http.StatusOK}, {ctx, http.StatusUnauthorized}} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/ai/workout-draft/logged-weights", bytes.NewReader(payload)).WithContext(request.ctx)
		handler.DraftLoggedWeights(rec, req)
		require.Equal(t, request.code, rec.Code, rec.Body.String())
		if request.code != http.StatusOK {
			continue
		}
		var got []DraftLoggedWeight
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
		require.Len(t, got, 1)
		require.Positive(t, got[0].ExerciseID)
		require.Equal(t, DraftLoggedWeight{ExerciseID: got[0].ExerciseID, Name: "Barbell Curl", CatalogID: "Barbell_Curl", WorkoutDate: day(-2) + "T00:00:00Z", Reps: 8, SetType: "working", Weight: 45}, got[0])
	}
}
