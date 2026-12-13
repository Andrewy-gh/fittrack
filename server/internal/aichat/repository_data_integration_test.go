package aichat

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	db "github.com/Andrewy-gh/fittrack/server/internal/database"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRepositoryChatDataReader_FiltersByUserDateAndExercise(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()

	const userID = "aichat-data-reader-user"
	const otherUserID = "aichat-data-reader-other-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestUser(t, pool, otherUserID)

	seedAIChatDataWorkout(t, pool, userID, "2026-06-30", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{{weight: ptrFloat64(225), reps: 5, setType: "working"}, {weight: ptrFloat64(235), reps: 3, setType: "working"}}},
		{name: "Romanian Deadlift", sets: []chatDataSetSeed{{weight: ptrFloat64(185), reps: 8, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, userID, "2026-06-15", "pull", []chatDataExerciseSeed{
		{name: "Deadlift", sets: []chatDataSetSeed{{weight: ptrFloat64(275), reps: 3, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, userID, "2026-05-20", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{{weight: ptrFloat64(205), reps: 5, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, otherUserID, "2026-06-29", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{{weight: ptrFloat64(315), reps: 1, setType: "working"}}},
	})

	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	end := time.Date(2026, 6, 30, 23, 59, 59, 0, time.UTC)
	workouts, err := repo.ListWorkoutsWithSets(ctx, userID, WorkoutHistoryFilter{
		LastN:        10,
		StartDate:    &start,
		EndDate:      &end,
		ExerciseName: "Back Squat",
	})

	require.NoError(t, err)
	require.Len(t, workouts, 1)
	assert.Equal(t, "2026-06-30", workouts[0].Date)
	assert.Equal(t, "lower body", workouts[0].Focus)
	require.Len(t, workouts[0].Exercises, 1)
	assert.Equal(t, "Back Squat", workouts[0].Exercises[0].Name)
	assert.Equal(t, []string{"225x5 working", "235x3 working"}, workouts[0].Exercises[0].Sets)
}

func TestChatLocalDayAcrossMidnight(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	const owner = "chat-local-day"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, owner)
	_, err := pool.Exec(ctx, `INSERT INTO workout(user_id,date,date_intent,calendar_date) VALUES
 ($1,'2026-04-15T02:30:00Z','instant',NULL),
 ($1,'2026-04-15T02:30:00Z','calendar','2026-04-14'),
 ($1,'2026-03-16T02:30:00Z','calendar','2026-03-16'),
 ($1,'2026-04-16T00:00:00Z','calendar','2026-04-16')`, owner)
	require.NoError(t, err)
	repo := NewRepository(slog.Default(), db.New(pool), pool)
	stamp := time.Date(2026, 4, 15, 2, 30, 0, 0, time.UTC)
	for _, tc := range []struct {
		zone, day      string
		matches, count int
	}{{"America/Los_Angeles", "2026-04-14", 2, 3}, {"Pacific/Auckland", "2026-04-15", 1, 2}, {"", "2026-04-15", 1, 2}} {
		t.Run(tc.zone, func(t *testing.T) {
			ctx, err := withRunDate(ctx, tc.zone, stamp)
			require.NoError(t, err)
			now := runDate(ctx, time.Now())
			assert.Contains(t, buildChatSystemPrompt(nil, nil, now, true), "Current date: "+tc.day+".")
			snapshot, err := repo.TrainingSnapshot(ctx, owner)
			require.NoError(t, err)
			assert.EqualValues(t, tc.count, snapshot.WorkoutsLast30D)
			assert.Equal(t, tc.day, snapshot.LastWorkoutDate)
			workouts, err := repo.ListWorkoutsWithSets(ctx, owner, WorkoutHistoryFilter{StartDate: &now, EndDate: &now})
			require.NoError(t, err)
			require.Len(t, workouts, tc.matches)
			for _, w := range workouts {
				assert.Equal(t, tc.day, w.Date)
			}
		})
	}
}

func TestChatLegacyWorkoutUsesDatabaseSessionDay(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	defer cleanup()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, "SET LOCAL TIME ZONE 'America/Los_Angeles'")
	require.NoError(t, err)
	const owner = "chat-legacy-day"
	_, err = tx.Exec(ctx, "INSERT INTO users(user_id) VALUES ($1)", owner)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, "INSERT INTO workout(date,user_id) VALUES ('2026-04-15T02:30:00Z',$1)", owner)
	require.NoError(t, err)
	ctx, err = withRunDate(ctx, "Pacific/Auckland", time.Date(2026, 4, 15, 2, 30, 0, 0, time.UTC))
	require.NoError(t, err)
	repo := NewRepository(slog.Default(), db.New(tx), pool)
	workouts, err := repo.ListWorkoutsWithSets(ctx, owner, WorkoutHistoryFilter{})
	require.NoError(t, err)
	require.Len(t, workouts, 1)
	require.Equal(t, "2026-04-14", workouts[0].Date)
}

func TestRepositoryChatDataReader_ResolveNamesAndSnapshotAreUserScoped(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()

	const userID = "aichat-data-reader-user"
	const otherUserID = "aichat-data-reader-other-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestUser(t, pool, otherUserID)

	seedAIChatDataWorkout(t, pool, userID, time.Now().UTC().AddDate(0, 0, -2).Format("2006-01-02"), "push", []chatDataExerciseSeed{
		{name: "Bench Press", sets: []chatDataSetSeed{{weight: ptrFloat64(185), reps: 5, setType: "working"}}},
		{name: "Barbell Row", sets: []chatDataSetSeed{{weight: ptrFloat64(155), reps: 8, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, userID, time.Now().UTC().AddDate(0, 0, -8).Format("2006-01-02"), "pull", []chatDataExerciseSeed{
		{name: "Bench Press", sets: []chatDataSetSeed{{weight: ptrFloat64(175), reps: 6, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, otherUserID, time.Now().UTC().Format("2006-01-02"), "push", []chatDataExerciseSeed{
		{name: "Bench Machine", sets: []chatDataSetSeed{{weight: ptrFloat64(250), reps: 4, setType: "working"}}},
	})

	for _, item := range []struct {
		days int
		name string
	}{{1, "Future lift"}, {-90, "Expired lift"}, {-89, "Boundary lift"}} {
		seedAIChatDataWorkout(t, pool, userID, time.Now().UTC().AddDate(0, 0, item.days).Format(time.DateOnly), "pull", []chatDataExerciseSeed{{name: item.name, sets: []chatDataSetSeed{{reps: 5, setType: "working"}}}})
	}
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	names, err := repo.ResolveExerciseNames(ctx, userID, "bench")
	require.NoError(t, err)
	assert.Equal(t, []string{"Bench Press"}, names)

	snapshot, err := repo.TrainingSnapshot(ctx, userID)
	require.NoError(t, err)
	require.NotNil(t, snapshot)
	assert.NotEmpty(t, snapshot.LastWorkoutDate)
	assert.EqualValues(t, 2, snapshot.WorkoutsLast30D)
	assert.Contains(t, snapshot.TopExercises, "Bench Press")
	assert.NotContains(t, snapshot.TopExercises, "Bench Machine")
	assert.NotContains(t, snapshot.TopExercises, "Future lift")
	assert.NotContains(t, snapshot.TopExercises, "Expired lift")
	assert.Contains(t, snapshot.TopExercises, "Boundary lift")
}

func TestRepositoryChatDataReader_CapsWorkoutLimit(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()

	const userID = "aichat-data-reader-limit-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	for i := 0; i < 25; i++ {
		date := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC).AddDate(0, 0, -i).Format("2006-01-02")
		seedAIChatDataWorkout(t, pool, userID, date, "general", []chatDataExerciseSeed{
			{name: "Bench Press", sets: []chatDataSetSeed{{weight: ptrFloat64(135), reps: 5, setType: "working"}}},
		})
	}

	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	workouts, err := repo.ListWorkoutsWithSets(ctx, userID, WorkoutHistoryFilter{LastN: 99})

	require.NoError(t, err)
	require.Len(t, workouts, 20)
	assert.Equal(t, "2026-07-01", workouts[0].Date)
	assert.Equal(t, "2026-06-12", workouts[19].Date)
}

func TestRepositoryChatDataReader_ExerciseStatsAreUserScoped(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()

	const userID = "aichat-exercise-stats-user"
	const otherUserID = "aichat-exercise-stats-other-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)
	seedAIChatRepositoryTestUser(t, pool, otherUserID)

	seedAIChatDataWorkout(t, pool, userID, "2026-06-30", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{
			{weight: ptrFloat64(135), reps: 5, setType: "warmup"},
			{weight: ptrFloat64(225), reps: 5, setType: "working"},
			{weight: ptrFloat64(235), reps: 3, setType: "working"},
			{weight: ptrFloat64(245), reps: 2, setType: "working"},
			{weight: ptrFloat64(255), reps: 1, setType: "working"},
		}},
	})
	seedAIChatDataWorkout(t, pool, userID, "2026-07-02", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{{weight: ptrFloat64(135), reps: 5, setType: "warmup"}}},
	})
	seedAIChatDataWorkout(t, pool, userID, "2026-05-15", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{{weight: ptrFloat64(205), reps: 6, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, otherUserID, "2026-06-29", "lower body", []chatDataExerciseSeed{
		{name: "Back Squat", sets: []chatDataSetSeed{{weight: ptrFloat64(405), reps: 1, setType: "working"}}},
	})

	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	stats, err := repo.ExerciseStats(ctx, userID, "Back Squat", "all")

	require.NoError(t, err)
	require.NotNil(t, stats)
	require.NotNil(t, stats.BestE1RM)
	assert.Equal(t, "Back Squat", stats.ExerciseName)
	assert.Equal(t, "all", stats.Window)
	assert.Equal(t, "2026-06-30", stats.BestE1RM.Date)
	assert.InDelta(t, 263.5, stats.BestE1RM.Weight, 0.01)
	assert.Equal(t, 2, stats.SessionCount)
	assert.Equal(t, []string{"225x5", "235x3", "245x2", "255x1"}, stats.LastSessionSets)
	assert.Len(t, stats.Trend, 2)
}

func TestRepositoryChatDataReader_LegacyBestAndRoundedTie(t *testing.T) {
	if testing.Short() {
		t.Skip("database integration")
	}
	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		t.Fatal("database unavailable")
	}
	defer cleanup()
	const owner = "aichat-legacy-numeric-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, owner)
	seedAIChatDataWorkout(t, pool, owner, "2026-06-01", "", []chatDataExerciseSeed{
		{name: "Legacy load", sets: []chatDataSetSeed{{weight: ptrFloat64(999999999.9), reps: 2, setType: "working"}}},
		{name: "Rounded tie", sets: []chatDataSetSeed{{weight: ptrFloat64(0.2), reps: 2, setType: "working"}}},
	})
	seedAIChatDataWorkout(t, pool, owner, "2026-06-02", "", []chatDataExerciseSeed{
		{name: "Rounded tie", sets: []chatDataSetSeed{{weight: ptrFloat64(0.2), reps: 1, setType: "working"}}},
	})
	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	legacy, err := repo.ExerciseStats(ctx, owner, "Legacy load", "all")
	require.NoError(t, err)
	require.NotNil(t, legacy.BestE1RM)
	assert.InDelta(t, 1066666666.56, legacy.BestE1RM.Weight, 0.01)
	tie, err := repo.ExerciseStats(ctx, owner, "Rounded tie", "all")
	require.NoError(t, err)
	require.NotNil(t, tie.BestE1RM)
	assert.InDelta(t, 0.21, tie.BestE1RM.Weight, 0.001)
	assert.Equal(t, "2026-06-02", tie.BestE1RM.Date, "rounded ties select the later workout, not the larger raw value")
}

func TestRepositoryChatDataReader_TrainingProfileDecodesArrays(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()

	const userID = "aichat-profile-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)

	_, err := pool.Exec(ctx, `
		INSERT INTO user_training_profile (
			user_id,
			primary_goal,
			experience_level,
			preferred_session_duration_minutes,
			usual_training_location,
			available_equipment,
			avoided_exercises,
			movement_limitations
		)
		VALUES ($1, 'hypertrophy', 'intermediate', 45, 'home', '["dumbbells", "bench"]'::jsonb, '["burpees"]'::jsonb, '["no overhead pressing"]'::jsonb)
	`, userID)
	require.NoError(t, err)

	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	profile, err := repo.TrainingProfile(ctx, userID)

	require.NoError(t, err)
	require.NotNil(t, profile)
	assert.Equal(t, "hypertrophy", profile.PrimaryGoal)
	assert.Equal(t, "intermediate", profile.ExperienceLevel)
	assert.EqualValues(t, 45, profile.PreferredSessionDurationMinutes)
	assert.Equal(t, "home", profile.UsualTrainingLocation)
	assert.Equal(t, []string{"dumbbells", "bench"}, profile.AvailableEquipment)
	assert.Equal(t, []string{"burpees"}, profile.AvoidedExercises)
	assert.Equal(t, []string{"no overhead pressing"}, profile.MovementLimitations)
	assert.True(t, profile.MovementLimitationsRecorded)
}

func TestRepositoryChatDataReader_UpdateTrainingProfilePartialUpsert(t *testing.T) {
	if testing.Short() {
		t.Skip("Skipping database-backed AI chat repository test in short mode")
	}

	pool, cleanup := setupAIChatRepositoryTestDatabase(t)
	if pool == nil {
		return
	}
	defer cleanup()

	const userID = "aichat-profile-update-user"
	ctx := context.Background()
	seedAIChatRepositoryTestUser(t, pool, userID)

	repo := NewRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), db.New(pool), pool)
	goal := "hypertrophy"
	location := "home"
	equipment := []string{"adjustable dumbbells", "bench"}
	profile, err := repo.UpdateTrainingProfile(ctx, userID, TrainingProfileUpdate{
		PrimaryGoal:           &goal,
		UsualTrainingLocation: &location,
		AvailableEquipment:    &equipment,
	})
	require.NoError(t, err)
	require.NotNil(t, profile)
	assert.Equal(t, "hypertrophy", profile.PrimaryGoal)
	assert.Equal(t, "home", profile.UsualTrainingLocation)
	assert.Equal(t, []string{"adjustable dumbbells", "bench"}, profile.AvailableEquipment)
	assert.False(t, profile.MovementLimitationsRecorded)
	assert.Empty(t, profile.MovementLimitations)

	goals := []string{"strength", "mobility"}
	profile, err = repo.UpdateTrainingProfile(ctx, userID, TrainingProfileUpdate{Goals: &goals})
	require.NoError(t, err)
	assert.Equal(t, goals, profile.Goals)
	assert.Equal(t, "strength", profile.PrimaryGoal)
	clearedGoals := []string{}
	profile, err = repo.UpdateTrainingProfile(ctx, userID, TrainingProfileUpdate{Goals: &clearedGoals})
	require.NoError(t, err)
	assert.Empty(t, profile.Goals)
	assert.Empty(t, profile.PrimaryGoal)
	experience := "intermediate"
	clearedGoal := ""
	limitations := []string{}
	profile, err = repo.UpdateTrainingProfile(ctx, userID, TrainingProfileUpdate{
		PrimaryGoal:         &clearedGoal,
		ExperienceLevel:     &experience,
		MovementLimitations: &limitations,
	})
	require.NoError(t, err)
	require.NotNil(t, profile)
	assert.Empty(t, profile.PrimaryGoal)
	assert.Equal(t, "intermediate", profile.ExperienceLevel)
	assert.Equal(t, "home", profile.UsualTrainingLocation)
	assert.Equal(t, []string{"adjustable dumbbells", "bench"}, profile.AvailableEquipment)
	assert.True(t, profile.MovementLimitationsRecorded)
	assert.Empty(t, profile.MovementLimitations)
}

type chatDataExerciseSeed struct {
	name string
	sets []chatDataSetSeed
}

type chatDataSetSeed struct {
	weight  *float64
	reps    int32
	setType string
}

func seedAIChatDataWorkout(t *testing.T, pool *pgxpool.Pool, userID string, date string, focus string, exercises []chatDataExerciseSeed) {
	t.Helper()

	ctx := context.Background()
	var workoutID int32
	err := pool.QueryRow(ctx, `
		INSERT INTO workout (date, workout_focus, user_id)
		VALUES ($1::date, $2, $3)
		RETURNING id
	`, date, focus, userID).Scan(&workoutID)
	require.NoError(t, err)

	for exerciseIndex, exercise := range exercises {
		var exerciseID int32
		err = pool.QueryRow(ctx, `
			INSERT INTO exercise (name, user_id)
			VALUES ($1, $2)
			ON CONFLICT (user_id, name) DO UPDATE SET name = EXCLUDED.name
			RETURNING id
		`, exercise.name, userID).Scan(&exerciseID)
		require.NoError(t, err)

		for setIndex, set := range exercise.sets {
			_, err = pool.Exec(ctx, `
				INSERT INTO "set" (exercise_id, workout_id, weight, reps, set_type, user_id, exercise_order, set_order)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			`, exerciseID, workoutID, set.weight, set.reps, set.setType, userID, exerciseIndex+1, setIndex+1)
			require.NoError(t, err)
		}
	}
}

func ptrFloat64(value float64) *float64 {
	return &value
}
