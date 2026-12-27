package exercise

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/require"
)

func TestExerciseNameVariants(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	queries := db.New(pool)
	repo := NewRepository(logger, queries)
	ctx := user.WithContext(context.Background(), exerciseTestUserA)
	other := user.WithContext(context.Background(), exerciseTestUserB)

	t.Run("variants reuse one exercise", func(t *testing.T) {
		results := make(chan db.Exercise, 6)
		for _, name := range []string{"Bench Press", "bench press", "Bench Press ", "\tBENCH PRESS", " bench Press", "Bench press"} {
			go func() {
				got, err := repo.GetOrCreateExercise(ctx, name, nil, exerciseTestUserA)
				if err != nil {
					t.Error(err)
				}
				results <- got
			}()
		}
		first := <-results
		require.NotZero(t, first.ID)
		require.Equal(t, strings.TrimSpace(first.Name), first.Name)
		for range 5 {
			require.Equal(t, first.ID, (<-results).ID)
		}

		catalogID := "Barbell_Bench_Press_-_Medium_Grip"
		tx, err := pool.Begin(ctx)
		require.NoError(t, err)
		defer tx.Rollback(ctx)
		again, err := repo.GetOrCreateExerciseTx(ctx, db.New(tx), "BENCH press", &catalogID, exerciseTestUserA)
		require.NoError(t, err)
		require.Equal(t, first.ID, again.ID)
		require.False(t, again.CatalogID.Valid, "an existing exercise keeps its classification")

		theirs, err := repo.GetOrCreateExercise(other, "bench press", nil, exerciseTestUserB)
		require.NoError(t, err)
		require.NotEqual(t, first.ID, theirs.ID)
	})

	t.Run("existing duplicates keep their own history", func(t *testing.T) {
		var upper, lower int32
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO exercise(name,user_id) VALUES ('Dip',$1) RETURNING id`, exerciseTestUserA).Scan(&upper))
		require.NoError(t, pool.QueryRow(ctx, `INSERT INTO exercise(name,user_id) VALUES ('dip',$1) RETURNING id`, exerciseTestUserA).Scan(&lower))
		for name, want := range map[string]int32{"Dip": upper, "dip": lower, "DIP": upper} {
			got, err := repo.GetOrCreateExercise(ctx, name, nil, exerciseTestUserA)
			require.NoError(t, err)
			require.Equal(t, want, got.ID, name)
		}
	})

	t.Run("a rename cannot create a variant", func(t *testing.T) {
		row, err := repo.GetOrCreateExercise(ctx, "Row", nil, exerciseTestUserA)
		require.NoError(t, err)
		curl, err := repo.GetOrCreateExercise(ctx, "Curl", nil, exerciseTestUserA)
		require.NoError(t, err)
		handler := NewHandler(logger, validator.New(), NewService(repo))
		rename := func(name string) int {
			id := strconv.Itoa(int(curl.ID))
			req := httptest.NewRequest(http.MethodPatch, "/api/exercises/"+id, strings.NewReader(`{"name":`+strconv.Quote(name)+`}`)).WithContext(ctx)
			req.SetPathValue("id", id)
			out := httptest.NewRecorder()
			handler.UpdateExerciseName(out, req)
			return out.Code
		}
		require.Equal(t, http.StatusConflict, rename(" row "))
		require.Equal(t, http.StatusNoContent, rename(" CURL "))
		renamed, err := repo.GetExerciseDetail(ctx, curl.ID, exerciseTestUserA)
		require.NoError(t, err)
		require.Equal(t, "CURL", renamed.Name)
		require.NotEqual(t, row.ID, renamed.ID)
	})

	t.Run("search puts the named exercise first", func(t *testing.T) {
		for _, name := range []string{"Squat", "Back Squat", "Box Squat", "Bulgarian Squat", "Front Squat", "Goblet Squat", "Hack Squat", "Jump Squat", "Overhead Squat", "Pistol Squat", "100% Row"} {
			_, err := repo.GetOrCreateExercise(ctx, name, nil, exerciseTestUserA)
			require.NoError(t, err)
		}
		find := func(query string) []string {
			rows, err := queries.ListExerciseNameMatches(ctx, db.ListExerciseNameMatchesParams{UserID: exerciseTestUserA, NameQuery: query, RowLimit: 8})
			require.NoError(t, err)
			names := make([]string, len(rows))
			for i, row := range rows {
				names[i] = row.Name
			}
			return names
		}
		for _, query := range []string{"Squat", "squat", "SQUAT"} {
			names := find(query)
			require.Len(t, names, 8)
			i, ok := MatchName(query, names)
			require.True(t, ok)
			require.Equal(t, "Squat", names[i])
		}
		require.Equal(t, []string{"100% Row"}, find("%"))
		require.Empty(t, find("_"))
	})
}
