package workout

import (
	"bytes"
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
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"
)

func TestWorkoutDateIntentReadProjectionHTTP(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	handler := NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, queries, pool, exercise.NewRepository(logger, queries, pool))))
	ctx := user.WithContext(context.Background(), "test-user-a")
	for _, tc := range []struct{ name, intent string }{
		{"legacy", ""},
		{"calendar", `,"dateIntent":{"kind":"calendar","date":"2026-01-01"}`},
		{"instant", `,"dateIntent":{"kind":"instant"}`},
	} {
		body := fmt.Sprintf(`{"date":"2026-01-01T00:00:00Z","notes":%q,"exercises":[{"name":"Read intent","sets":[{"reps":1,"setType":"working"}]}]%s}`, tc.name, tc.intent)
		req := httptest.NewRequest(http.MethodPost, "/api/workouts", bytes.NewBufferString(body)).WithContext(ctx)
		out := httptest.NewRecorder()
		handler.CreateWorkout(out, req)
		require.Equal(t, http.StatusOK, out.Code, out.Body.String())
	}
	out := httptest.NewRecorder()
	handler.ListWorkouts(out, httptest.NewRequest(http.MethodGet, "/api/workouts", nil).WithContext(ctx))
	require.Equal(t, http.StatusOK, out.Code, out.Body.String())
	var rows []map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(out.Body.Bytes(), &rows))
	require.Len(t, rows, 3)
	for _, row := range rows {
		require.NotContains(t, row, "date_intent")
		require.NotContains(t, row, "calendar_date")
		var name string
		require.NoError(t, json.Unmarshal(row["notes"], &name))
		var id int32
		require.NoError(t, json.Unmarshal(row["id"], &id))
		expected := "null"
		switch name {
		case "calendar":
			expected = `{"kind":"calendar","date":"2026-01-01"}`
		case "instant":
			expected = `{"kind":"instant"}`
		}
		require.JSONEq(t, expected, string(row["dateIntent"]))
		req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workouts/%d", id), nil).WithContext(ctx)
		req.SetPathValue("id", fmt.Sprint(id))
		detail := httptest.NewRecorder()
		handler.GetWorkoutWithSets(detail, req)
		require.Equal(t, http.StatusOK, detail.Code, detail.Body.String())
		var object map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(detail.Body.Bytes(), &object))
		require.NotContains(t, object, "date_intent")
		require.NotContains(t, object, "calendar_date")
		require.JSONEq(t, expected, string(object["dateIntent"]))
	}
	var exerciseID int32
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM exercise WHERE name='Read intent' AND user_id='test-user-a'`).Scan(&exerciseID))
	exercises := exercise.NewService(logger, exercise.NewRepository(logger, queries, pool))
	history, err := exercises.GetExerciseWithSets(ctx, exerciseID)
	require.NoError(t, err)
	recent, err := exercises.GetRecentSetsForExercise(ctx, exerciseID)
	require.NoError(t, err)
	var detailIntents, recentIntents []*DateIntent
	for _, row := range history.Sets {
		detailIntents = append(detailIntents, row.DateIntent)
	}
	for _, row := range recent {
		recentIntents = append(recentIntents, row.DateIntent)
	}
	want := []*DateIntent{nil, {Kind: "calendar", Date: new("2026-01-01")}, {Kind: "instant"}}
	require.ElementsMatch(t, want, detailIntents)
	require.ElementsMatch(t, want, recentIntents)
	other := httptest.NewRecorder()
	handler.ListWorkouts(other, httptest.NewRequest(http.MethodGet, "/api/workouts", nil).WithContext(user.WithContext(context.Background(), "test-user-b")))
	require.Equal(t, http.StatusOK, other.Code)
	require.JSONEq(t, `[]`, other.Body.String())
}

func TestWorkoutDateIntentHTTPPersistence(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	var log bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&log, nil))
	queries := db.New(pool)
	handler := NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, queries, pool, exercise.NewRepository(logger, queries, pool))))
	const owner, other = "test-user-a", "test-user-b"
	ctx := user.WithContext(context.Background(), owner)
	exercises := `"exercises":[{"name":"Intent exercise","sets":[{"reps":1,"setType":"working"}]}]`
	body := func(date, intent string) string {
		return fmt.Sprintf(`{"date":%q,"notes":"intent-test",%s%s}`, date, exercises, intent)
	}
	post := httptest.NewRequest(http.MethodPost, "/api/workouts", bytes.NewBufferString(body("2026-01-01T00:00:00.123456Z", `,"dateIntent":{"kind":"calendar","date":"2026-01-01"}`))).WithContext(ctx)
	out := httptest.NewRecorder()
	handler.CreateWorkout(out, post)
	require.Equal(t, http.StatusOK, out.Code, out.Body.String())
	var id int32
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM workout WHERE user_id=$1 AND notes=$2`, "test-user-a", "intent-test").Scan(&id))
	put := func(ctx context.Context, payload string, status int) {
		req := httptest.NewRequest(http.MethodPut, fmt.Sprintf("/api/workouts/%d", id), bytes.NewBufferString(payload)).WithContext(ctx)
		req.SetPathValue("id", fmt.Sprint(id))
		response := httptest.NewRecorder()
		handler.UpdateWorkout(response, req)
		require.Equal(t, status, response.Code, response.Body.String())
	}
	check := func(wantTimestamp string, wantKind, wantDate *string) {
		var ts time.Time
		var kind, date *string
		err := pool.QueryRow(ctx, `SELECT date, date_intent, calendar_date::text FROM workout WHERE id=$1 AND user_id=$2`, id, owner).Scan(&ts, &kind, &date)
		require.NoError(t, err)
		require.Equal(t, wantTimestamp, ts.UTC().Format(time.RFC3339Nano))
		require.Equal(t, wantKind, kind)
		require.Equal(t, wantDate, date)
	}
	const original = "2026-01-01T00:00:00.123456Z"
	const moved = "2026-01-02T00:00:00Z"
	const calendar = `,"dateIntent":{"kind":"calendar","date":"2026-01-01"}`
	kind, date := "calendar", "2026-01-01"
	check(original, &kind, &date)
	// Old client on the new server: same persisted microsecond and different offset.
	put(ctx, body("2026-01-01T01:00:00.123456789+01:00", ""), http.StatusNoContent)
	check(original, &kind, &date)
	put(ctx, body(moved, ""), http.StatusNoContent)
	check(moved, nil, nil)
	put(ctx, body(original, calendar), http.StatusNoContent)
	check(original, &kind, &date)

	// The exact prior server statement from 9bb910a's sqlc output. It can
	// still run during rolling deploy or binary rollback against upgraded PG.
	const legacyUpdate = `-- name: UpdateWorkout :one
UPDATE workout
SET
    date = COALESCE($1::timestamptz, date),
    notes = CASE WHEN $2::boolean THEN $3::text ELSE notes END,
    workout_focus = CASE WHEN $4::boolean THEN $5::text ELSE workout_focus END,
    updated_at = NOW()
WHERE id = $6 AND user_id = $7
RETURNING id
`
	legacyPut := func(value, userID string, wantErr error) {
		timestamp, err := time.Parse(time.RFC3339Nano, value)
		require.NoError(t, err)
		var returnedID int32
		err = pool.QueryRow(ctx, legacyUpdate, timestamp, false, nil, false, nil, id, userID).Scan(&returnedID)
		if wantErr != nil {
			require.ErrorIs(t, err, wantErr)
			return
		}
		require.NoError(t, err)
		require.Equal(t, id, returnedID)
	}
	legacyPut(moved, other, pgx.ErrNoRows)
	put(user.WithContext(ctx, other), body(moved, calendar), http.StatusNotFound)
	check(original, &kind, &date)
	legacyPut("2026-01-01T01:00:00.123456789+01:00", owner, nil)
	check(original, &kind, &date)
	legacyPut(moved, owner, nil)
	check(moved, nil, nil)

	put(ctx, body(original, calendar), http.StatusNoContent)
	// Explicitly retain the same calendar day while changing the timestamp.
	put(ctx, body(moved, calendar), http.StatusNoContent)
	check(moved, &kind, &date)
	// PostgreSQL rejects a NUL in exercise text after the transaction wrote
	// metadata and replaced intent. The failed PUT must restore both and the set.
	broken := `{"date":"2026-01-03T00:00:00Z","dateIntent":{"kind":"instant"},"exercises":[{"name":"Bad\u0000name","sets":[{"reps":1,"setType":"working"}]}]}`
	put(ctx, broken, http.StatusInternalServerError)
	require.Contains(t, log.String(), "SQLSTATE 22021")
	check(moved, &kind, &date)
	var setCount int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM "set" WHERE workout_id=$1 AND user_id=$2`, id, owner).Scan(&setCount))
	require.Equal(t, 1, setCount)

	instant := "instant"
	put(ctx, body(original, `,"dateIntent":{"kind":"instant"}`), http.StatusNoContent)
	check(original, &instant, nil)
	put(ctx, body(original, `,"dateIntent":null`), http.StatusNoContent)
	check(original, nil, nil)
}
