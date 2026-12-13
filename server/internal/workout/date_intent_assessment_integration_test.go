package workout

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAssessmentAndEvidenceCalendarIntentBoundaries(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	const owner = "test-user-a"
	ctx := user.WithContext(setTestUserContext(context.Background(), t, pool, owner), owner)
	exerciseID := insertEvidenceExercise(t, pool, ctx, owner, "Calendar intent movement", nil)
	ids := map[string]int32{}
	for _, tc := range []struct {
		name, stamp string
		calendar    *string
		count       int
	}{
		{"calendar-inside", "2026-03-09T02:00:00Z", stringPtrForIntentTest("2026-03-09"), 2},
		{"calendar-outside", "2026-03-10T04:00:00Z", stringPtrForIntentTest("2026-03-08"), 4},
		{"legacy", "2026-03-10T04:00:00Z", nil, 1},
		{"instant", "2026-03-10T04:00:00Z", nil, 1},
	} {
		when, err := time.Parse(time.RFC3339, tc.stamp)
		require.NoError(t, err)
		id := insertEvidenceWorkout(t, pool, ctx, owner, when)
		ids[tc.name] = id
		if tc.calendar != nil {
			_, err = pool.Exec(ctx, `UPDATE workout SET date_intent='calendar', calendar_date=$1::date WHERE id=$2 AND user_id=$3`, *tc.calendar, id, owner)
			require.NoError(t, err)
		}
		if tc.name == "instant" {
			_, err = pool.Exec(ctx, `UPDATE workout SET date_intent='instant' WHERE id=$1 AND user_id=$2`, id, owner)
			require.NoError(t, err)
		}
		for i := 1; i <= tc.count; i++ {
			insertEvidenceSet(t, pool, ctx, owner, id, exerciseID, nil, 5, "working", 1, int32(i))
		}
	}
	otherCtx := user.WithContext(setTestUserContext(context.Background(), t, pool, "test-user-b"), "test-user-b")
	otherExercise := insertEvidenceExercise(t, pool, otherCtx, "test-user-b", "Other owner", nil)
	otherWorkout := insertEvidenceWorkout(t, pool, otherCtx, "test-user-b", time.Date(2026, 3, 10, 4, 0, 0, 0, time.UTC))
	insertEvidenceSet(t, pool, otherCtx, "test-user-b", otherWorkout, otherExercise, nil, 5, "working", 1, 1)
	queries := db.New(pool)
	now := time.Date(2026, 3, 17, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	period := TrainingEvidenceRequest{StartDate: "2026-03-09", Timezone: "America/New_York"}
	t.Run("assessment HTTP", func(t *testing.T) {
		handler := NewAssessmentHandler(NewAssessmentService(queries, clock), slog.New(slog.NewTextHandler(io.Discard, nil)))
		req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/exercises/%d/assessment?startDate=2026-03-09&timezone=America%%2FNew_York", exerciseID), nil).WithContext(ctx)
		req.SetPathValue("id", fmt.Sprint(exerciseID))
		out := httptest.NewRecorder()
		handler.Get(out, req)
		require.Equal(t, http.StatusOK, out.Code, out.Body.String())
		var got StrengthAssessment
		require.NoError(t, json.Unmarshal(out.Body.Bytes(), &got))
		var gotIDs []int32
		for _, session := range got.Sessions {
			gotIDs = append(gotIDs, session.WorkoutID)
			if session.WorkoutID == ids["calendar-inside"] {
				assert.Equal(t, "2026-03-09", session.LocalDate)
				assert.Equal(t, "2026-03-09T02:00:00Z", session.Date.UTC().Format(time.RFC3339))
			}
		}
		assert.ElementsMatch(t, []int32{ids["calendar-inside"], ids["legacy"], ids["instant"]}, gotIDs)
		assert.Equal(t, 4, got.WorkingSets)
		assert.Equal(t, 2, got.TrainingDays)
	})
	t.Run("muscle contributions HTTP", func(t *testing.T) {
		handler := NewMuscleContributionHandler(NewMuscleContributionService(queries, clock), slog.New(slog.NewTextHandler(io.Discard, nil)))
		req := httptest.NewRequest(http.MethodGet, "/api/analytics/muscle-contributions?startDate=2026-03-09&timezone=America%2FNew_York", nil).WithContext(ctx)
		out := httptest.NewRecorder()
		handler.Get(out, req)
		require.Equal(t, http.StatusOK, out.Code, out.Body.String())
		var got MuscleContributions
		require.NoError(t, json.Unmarshal(out.Body.Bytes(), &got))
		assert.Equal(t, 4, got.WorkingSets)
	})
	t.Run("evidence service", func(t *testing.T) {
		got, err := NewEvidenceService(queries, clock).Summarize(ctx, period)
		require.NoError(t, err)
		assert.Equal(t, 3, got.Activity.LoggedWorkoutCount)
		assert.Equal(t, 2, got.Activity.WorkingSetLocalDayCount)
		assert.Equal(t, 4, got.Classification.TotalWorkingSetCount)
	})
}

func stringPtrForIntentTest(value string) *string { return &value }
