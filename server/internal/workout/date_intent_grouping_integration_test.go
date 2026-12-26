package workout

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWorkoutDayGroupingMixedIntentHTTP(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	ctx := user.WithContext(context.Background(), "test-user-a")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	exRepo := exercise.NewRepository(logger, queries)
	workouts := NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, queries, pool, exRepo)))
	exercises := exercise.NewHandler(logger, validator.New(), exercise.NewService(exRepo))
	var exerciseID int32
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO exercise(name,user_id) VALUES ('Mixed day','test-user-a') RETURNING id`).Scan(&exerciseID))
	var sessionDay string
	require.NoError(t, pool.QueryRow(ctx, `SELECT ('2026-03-08T05:00:00Z'::timestamptz)::date::text`).Scan(&sessionDay))
	ids := make(map[string]int32)
	for _, tc := range []struct {
		name        string
		intent, day *string
	}{
		{"legacy", nil, nil}, {"calendar", new("calendar"), new("2026-03-08")}, {"instant", new("instant"), nil},
	} {
		var id int32
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workout(user_id,date,date_intent,calendar_date) VALUES ('test-user-a','2026-03-08T05:00:00Z',$1,$2::date) RETURNING id`, tc.intent, tc.day).Scan(&id))
		ids[tc.name] = id
		_, err := pool.Exec(ctx, `INSERT INTO "set"(user_id,workout_id,exercise_id,reps,set_type,exercise_order,set_order) VALUES ('test-user-a',$1,$2,5,'working',0,0)`, id, exerciseID)
		require.NoError(t, err)
	}
	// The same civil-day boundary in summer and winter distinguishes IANA CET
	// from PostgreSQL's default fixed-offset abbreviation. Also exercise a
	// region name on both sides of its spring clock change.
	instants := []string{"2026-07-01T22:30:00Z", "2026-01-01T22:30:00Z", "2026-03-08T07:30:00Z", "2026-03-09T07:30:00Z"}
	for _, at := range instants {
		var id int32
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workout(user_id,date,date_intent) VALUES ('test-user-a',$1::text::timestamptz,'instant') RETURNING id`, at).Scan(&id))
		ids[at] = id
		_, err := pool.Exec(ctx, `INSERT INTO "set"(user_id,workout_id,exercise_id,reps,set_type,exercise_order,set_order) VALUES ('test-user-a',$1,$2,5,'working',0,0)`, id, exerciseID)
		require.NoError(t, err)
	}
	for _, tc := range []struct{ query, zone, instant string }{{"", "", sessionDay}, {"?timezone=" + url.QueryEscape("America/Los_Angeles"), "America/Los_Angeles", "2026-03-07"}, {"?timezone=Asia%2FTokyo", "Asia/Tokyo", "2026-03-08"}, {"?timezone=CET", "CET", "2026-03-08"}} {
		t.Run(tc.query, func(t *testing.T) {
			out := httptest.NewRecorder()
			workouts.GetContributionData(out, httptest.NewRequest(http.MethodGet, "/api/workouts/contribution-data"+tc.query, nil).WithContext(ctx))
			require.Equal(t, http.StatusOK, out.Code, out.Body.String())
			var contribution ContributionDataResponse
			require.NoError(t, json.Unmarshal(out.Body.Bytes(), &contribution))
			got := map[int32]string{}
			intents := map[int32]*DateIntent{}
			for _, day := range contribution.Days {
				for _, item := range day.Workouts {
					got[item.ID] = day.Date
					intents[item.ID] = item.DateIntent
				}
			}
			require.Equal(t, tc.instant, got[ids["legacy"]])
			require.Equal(t, "2026-03-08", got[ids["calendar"]])
			require.Equal(t, tc.instant, got[ids["instant"]])
			require.Nil(t, intents[ids["legacy"]])
			require.Equal(t, &DateIntent{Kind: "calendar", Date: new("2026-03-08")}, intents[ids["calendar"]])
			require.Equal(t, &DateIntent{Kind: "instant"}, intents[ids["instant"]])
			req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/exercises/%d/metrics-history%s", exerciseID, tc.query), nil).WithContext(ctx)
			req.SetPathValue("id", fmt.Sprint(exerciseID))
			response := httptest.NewRecorder()
			exercises.GetExerciseMetricsHistory(response, req)
			require.Equal(t, http.StatusOK, response.Code, response.Body.String())
			var metrics exercise.ExerciseMetricsHistoryResponse
			require.NoError(t, json.Unmarshal(response.Body.Bytes(), &metrics))
			points := map[int32]string{}
			for _, point := range metrics.Points {
				if point.WorkoutID != nil {
					points[*point.WorkoutID] = point.Date.Format("2006-01-02")
				}
			}
			require.Equal(t, tc.instant, points[ids["legacy"]])
			require.Equal(t, "2026-03-08", points[ids["calendar"]])
			require.Equal(t, tc.instant, points[ids["instant"]])
			for _, at := range instants {
				var day string
				if tc.zone == "" {
					require.NoError(t, pool.QueryRow(ctx, `SELECT ($1::text::timestamptz)::date::text`, at).Scan(&day))
				} else {
					location, err := time.LoadLocation(tc.zone)
					require.NoError(t, err)
					instant, err := time.Parse(time.RFC3339, at)
					require.NoError(t, err)
					day = instant.In(location).Format(time.DateOnly)
				}
				assert.Equal(t, day, got[ids[at]], "activity: %s in %s", at, tc.zone)
				assert.Equal(t, day, points[ids[at]], "metrics: %s in %s", at, tc.zone)
			}
		})
	}
}
