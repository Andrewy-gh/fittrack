package exercise

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/Andrewy-gh/fittrack/server/internal/exercisecatalog"
	"github.com/Andrewy-gh/fittrack/server/internal/user"
	"github.com/go-playground/validator/v10"
	"github.com/stretchr/testify/require"
)

func TestMusclesValid(t *testing.T) {
	require.True(t, Muscles{Primary: exercisecatalog.Muscles}.valid())
	require.True(t, Muscles{Primary: []string{"quadriceps", "glutes"}, Secondary: []string{"hamstrings"}}.valid())
	for name, muscles := range map[string]Muscles{
		"no primary": {Secondary: []string{"chest"}},
		"two roles":  {Primary: []string{"chest"}, Secondary: []string{"chest"}},
		"repeated":   {Primary: []string{"chest", "chest"}},
		"unknown":    {Primary: []string{"heart"}},
	} {
		require.False(t, muscles.valid(), name)
	}
}

func TestMuscleChoiceOwnershipAndCatalogReset(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupTestDatabase(t)
	defer cleanup()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	service := NewService(NewRepository(logger, db.New(pool)))
	handler := NewHandler(logger, validator.New(), service)
	ctx := user.WithContext(context.Background(), exerciseTestUserA)
	id := setupTestExercise(t, pool, exerciseTestUserA, "My custom squat")
	otherID := setupTestExercise(t, pool, exerciseTestUserB, "My custom squat")
	mutate := func(who, body string, target int32, status int) {
		t.Helper()
		req := httptest.NewRequest("PUT", fmt.Sprintf("/api/exercises/%d/muscles", target), strings.NewReader(body))
		req.SetPathValue("id", fmt.Sprint(target))
		if who != "" {
			req = req.WithContext(user.WithContext(context.Background(), who))
		}
		response := httptest.NewRecorder()
		handler.UpdateMuscles(response, req)
		require.Equal(t, status, response.Code, response.Body.String())
	}
	saved := func() ExerciseDetailExerciseResponse {
		t.Helper()
		detail, err := service.GetExerciseWithSets(ctx, id)
		require.NoError(t, err)
		return detail.Exercise
	}
	require.Nil(t, saved().Muscles)

	const choice = `{"primary":["quadriceps","glutes"],"secondary":["hamstrings"]}`
	mutate("", choice, id, 401)
	mutate(exerciseTestUserB, choice, id, 404)
	mutate(exerciseTestUserA, choice, otherID, 404)
	for _, body := range []string{
		`{}`, `{"primary":["chest"]}`, `{"primary":null,"secondary":[]}`,
		`{"primary":[],"secondary":["chest"]}`, `{"primary":["chest"],"secondary":["chest"]}`,
		`{"primary":["heart"],"secondary":[]}`, `{"primary":["chest"],"secondary":[],"name":"changed"}`,
	} {
		mutate(exerciseTestUserA, body, id, 400)
	}
	require.Nil(t, saved().Muscles)

	// The choice and the catalog link are independent.
	mutate(exerciseTestUserA, choice, id, 204)
	want := &Muscles{Primary: []string{"quadriceps", "glutes"}, Secondary: []string{"hamstrings"}}
	require.Equal(t, want, saved().Muscles)
	require.Nil(t, saved().Catalog)
	require.NoError(t, service.UpdateCatalog(ctx, id, "Barbell_Full_Squat"))
	require.Equal(t, want, saved().Muscles)
	require.Equal(t, "Barbell_Full_Squat", saved().Catalog.ID)

	mutate(exerciseTestUserA, `{"primary":["glutes"],"secondary":[]}`, id, 204)
	require.Equal(t, &Muscles{Primary: []string{"glutes"}, Secondary: []string{}}, saved().Muscles)

	// Routes that do not load the choice must not report it as empty.
	list, err := service.ListExercises(ctx)
	require.NoError(t, err)
	body, err := json.Marshal(list)
	require.NoError(t, err)
	require.NotContains(t, string(body), "muscles")

	mutate(exerciseTestUserA, `{"primary":[],"secondary":[]}`, id, 204)
	require.Nil(t, saved().Muscles)
	require.Equal(t, "Barbell_Full_Squat", saved().Catalog.ID)

	// The database accepts every known label and rejects choices the API would.
	_, err = pool.Exec(ctx, `UPDATE exercise SET primary_muscles=$2, secondary_muscles='{}' WHERE id=$1`, id, exercisecatalog.Muscles)
	require.NoError(t, err)
	for _, set := range []string{
		`primary_muscles='{chest}', secondary_muscles=NULL`,
		`primary_muscles=NULL, secondary_muscles='{}'`,
		`primary_muscles='{}', secondary_muscles='{chest}'`,
		`primary_muscles='{chest}', secondary_muscles='{chest}'`,
		`primary_muscles='{heart}', secondary_muscles='{}'`,
		`primary_muscles='{NULL}', secondary_muscles='{}'`,
	} {
		_, err = pool.Exec(ctx, `UPDATE exercise SET `+set+` WHERE id=$1`, id)
		require.ErrorContains(t, err, "exercise_muscles_check", set)
	}
}
