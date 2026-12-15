package workout

import (
	"context"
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
	"github.com/stretchr/testify/require"
)

func TestAssistantWorkoutSave(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	q := db.New(pool)
	h := NewHandler(logger, validator.New(), NewService(logger, NewRepository(logger, q, pool, exercise.NewRepository(logger, q, pool))))
	const owner = "test-user-a"
	ctx := user.WithContext(context.Background(), owner)
	var id string
	for i := 0; i < 10; i++ {
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO assistant_draft(user_id, client_id, fingerprint, proposal) VALUES ($1,'claude',$2,'{}') RETURNING id::text`, owner, fmt.Sprint(i)).Scan(&id))
	}
	count := func(want int) {
		var n int
		require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM assistant_draft WHERE user_id=$1`, owner).Scan(&n))
		require.Equal(t, want, n)
	}
	post := func(who, extra string) *httptest.ResponseRecorder {
		body := fmt.Sprintf(`{"assistantDraftId":%q,"date":"2026-12-14T12:00:00Z","exercises":[{"name":"Squat","sets":[{"reps":5,"setType":"working"}]}]%s}`, id, extra)
		out := httptest.NewRecorder()
		h.CreateWorkout(out, httptest.NewRequest(http.MethodPost, "/api/workouts", strings.NewReader(body)).WithContext(user.WithContext(context.Background(), who)))
		return out
	}
	require.Equal(t, 409, post("test-user-b", "").Code)
	// Recommendation validation runs after writing the workout and its sets.
	bad := post(owner, `,"recommendations":[{"exerciseName":"Different","recommendation":{"exerciseId":1,"readiness":"normal","explanation":"test","policyVersion":"exercise-plan-v2"}}]`)
	require.Equal(t, 400, bad.Code, bad.Body.String())
	require.Contains(t, bad.Body.String(), "invalid recommendation context")
	count(10)
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- post(owner, "") }()
	}
	for range 2 {
		out := <-results
		require.Equal(t, 200, out.Code, out.Body.String())
	}
	count(9)
	require.Equal(t, 409, post(owner, `,"notes":"different session"`).Code)
	out := httptest.NewRecorder()
	h.ListWorkouts(out, httptest.NewRequest("GET", "/api/workouts", nil).WithContext(ctx))
	require.Equal(t, 200, out.Code)
	require.Contains(t, out.Body.String(), id)
	require.Equal(t, 1, strings.Count(out.Body.String(), `"assistantDraftId"`))
}
