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
	"strings"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercise"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type beforeSetsRead struct{ write func() }

func (tr *beforeSetsRead) TraceQueryStart(ctx context.Context, _ *pgx.Conn, query pgx.TraceQueryStartData) context.Context {
	if tr.write != nil && strings.Contains(query.SQL, "-- name: GetWorkoutWithSets :many") {
		write := tr.write
		tr.write = nil
		write()
	}
	return ctx
}

func (*beforeSetsRead) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func TestWorkoutDetailSnapshotAndNotesRoundTrip(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	ctx := user.WithContext(context.Background(), "test-user-a")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := func(p *pgxpool.Pool) *WorkoutHandler {
		q := db.New(p)
		return NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, q, p, exercise.NewRepository(logger, q, p))))
	}
	writer := handler(pool)
	var id int32
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workout(user_id,date,notes,date_intent,calendar_date)
		VALUES ('test-user-a','2026-11-22T08:00:00Z','old snapshot','calendar','2026-11-22') RETURNING id`).Scan(&id))
	path := fmt.Sprintf("/api/workouts/%d", id)
	call := func(h *WorkoutHandler, requestCtx context.Context, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body)).WithContext(requestCtx)
		req.SetPathValue("id", strings.TrimPrefix(path, "/api/workouts/"))
		out := httptest.NewRecorder()
		if method == http.MethodPut {
			h.UpdateWorkout(out, req)
		} else {
			h.GetWorkoutWithSets(out, req)
		}
		return out
	}
	empty := call(writer, ctx, http.MethodGet, path, "")
	require.Equal(t, 200, empty.Code, empty.Body.String())
	var d WorkoutDetailResponse
	require.NoError(t, json.Unmarshal(empty.Body.Bytes(), &d))
	require.NotNil(t, d.Sets)
	require.Empty(t, d.Sets)
	require.Equal(t, "2026-11-22", *d.DateIntent.Date)
	require.Equal(t, 404, call(writer, user.WithContext(ctx, "test-user-b"), http.MethodGet, path, "").Code)
	require.Equal(t, 404, call(writer, ctx, http.MethodGet, "/api/workouts/"+fmt.Sprint(id+1_000_000), "").Code)

	put := func(date, day, notes string, reps int) {
		body := fmt.Sprintf(`{"date":%q,"dateIntent":{"kind":"calendar","date":%q},"notes":%q,"exercises":[{"name":"Snapshot exercise","sets":[{"reps":%d,"weight":10,"setType":"working"}]}]}`, date, day, notes, reps)
		out := call(writer, ctx, http.MethodPut, path, body)
		require.Equal(t, 204, out.Code, out.Body.String())
	}
	put("2026-11-22T08:00:00Z", "2026-11-22", "old snapshot", 3)
	interleaved := false
	trace := &beforeSetsRead{write: func() {
		put("2026-11-23T08:00:00Z", "2026-11-23", "new snapshot", 7)
		interleaved = true
	}}
	cfg := pool.Config()
	cfg.ConnConfig.Tracer = trace
	readPool, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	defer readPool.Close()
	out := call(handler(readPool), ctx, http.MethodGet, path, "")
	require.True(t, interleaved, "writer must commit before the sets-bearing query")
	require.Equal(t, 200, out.Code, out.Body.String())
	var read WorkoutDetailResponse
	require.NoError(t, json.Unmarshal(out.Body.Bytes(), &read))
	require.Len(t, read.Sets, 1)
	set := read.Sets[0]
	require.Equal(t, "2026-11-23T08:00:00Z", set.WorkoutDate.UTC().Format("2006-01-02T15:04:05Z07:00"))
	require.Equal(t, "new snapshot", *set.WorkoutNotes)
	require.EqualValues(t, 7, set.Reps)
	require.NotNil(t, read.DateIntent)
	require.NotNil(t, read.DateIntent.Date)
	// The existing edit form replays date, dateIntent and sets when only notes change.
	put(set.WorkoutDate.UTC().Format("2006-01-02T15:04:05Z07:00"), *read.DateIntent.Date, "edited notes only", int(set.Reps))
	out = call(writer, ctx, http.MethodGet, path, "")
	require.Equal(t, 200, out.Code, out.Body.String())
	var saved WorkoutDetailResponse
	require.NoError(t, json.Unmarshal(out.Body.Bytes(), &saved))
	require.Len(t, saved.Sets, 1)
	require.Equal(t, "edited notes only", *saved.Sets[0].WorkoutNotes)
	require.EqualValues(t, 7, saved.Sets[0].Reps)
	assert.Equal(t, "2026-11-23", *read.DateIntent.Date, "read must not combine old date intent and new sets")
	assert.Equal(t, "2026-11-23", *saved.DateIntent.Date, "notes-only save must not restore the old day")
}
