package aichat

import (
	"strings"
	"testing"

	"github.com/Andrewy-gh/fittrack/server/internal/workout"
)

func TestWorkoutDraftQualityVolume(t *testing.T) {
	tests := []struct {
		name      string
		input     WorkoutGenerationToolInput
		draft     *workout.CreateWorkoutRequest
		wantError string
	}{
		{"under-scoped hypertrophy",
			WorkoutGenerationToolInput{FitnessGoal: "hypertrophy", Equipment: "full gym", SessionDuration: 45, WorkoutFocus: "pull", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Lat Pulldown", 10, 2),
				draftWithWorkingSets("Cable Row", 12, 2),
			), "working sets"},
		{"explicit beginner lower volume",
			WorkoutGenerationToolInput{FitnessLevel: "beginner", FitnessGoal: "strength", Equipment: "dumbbells, bench", SessionDuration: 45, WorkoutFocus: "beginner upper body", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Dumbbell Bench Press", 8, 2),
				draftWithWorkingSets("One-Arm Dumbbell Row", 10, 2),
			), ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assertWorkoutQuality(t, tt.input, tt.draft, tt.wantError)
		})
	}

	t.Run("removes the rest charged for the final set", func(t *testing.T) {
		input := WorkoutGenerationToolInput{
			FitnessGoal: "hypertrophy", Equipment: "full gym", SessionDuration: 89,
			WorkoutFocus: "push", Injuries: "none",
		}
		warmup := draftWithWorkingSets("Pushups", 10, 1)
		warmup.Sets[0].SetType = "warmup"
		for _, tt := range []struct {
			name      string
			exercises []workout.ExerciseInput
			want      float64
		}{
			{"final working set", []workout.ExerciseInput{warmup, draftWithWorkingSets("Bench Press", 10, 18)}, 44.25},
			{"final warm-up", []workout.ExerciseInput{draftWithWorkingSets("Bench Press", 10, 18), warmup}, 44.75},
		} {
			t.Run(tt.name, func(t *testing.T) {
				draft := validDraftWithExercises(tt.exercises...)
				if got := estimateWorkoutDurationMinutes(input, draft); got != tt.want {
					t.Errorf("estimateWorkoutDurationMinutes() = %v, want %v", got, tt.want)
				}
			})
		}
	})

	t.Run("duration scaling", func(t *testing.T) {
		for _, tt := range []struct {
			duration, want int
		}{
			{25, 5},
			{60, 12},
		} {
			input := WorkoutGenerationToolInput{
				FitnessGoal: "hypertrophy", Equipment: "dumbbells", SessionDuration: tt.duration,
				WorkoutFocus: "upper body", Injuries: "none",
			}
			if got := minimumWorkingSets(input); got != tt.want {
				t.Errorf("minimumWorkingSets() for %d minutes = %d, want %d", tt.duration, got, tt.want)
			}
		}
	})
}

func TestWorkoutDraftQualityEquipment(t *testing.T) {
	tests := []struct {
		name      string
		input     WorkoutGenerationToolInput
		draft     *workout.CreateWorkoutRequest
		wantError string
	}{
		{"barbell with bodyweight only",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "bodyweight only", SessionDuration: 30, WorkoutFocus: "full body", SpaceConstraints: "home", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Barbell Back Squat", 8, 3),
			), "barbell"},
		{"gym location implies equipment",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", SessionDuration: 30, WorkoutFocus: "full body", SpaceConstraints: "gym", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Barbell Back Squat", 8, 3),
				draftWithWorkingSets("Seated Cable Row", 10, 3),
				draftWithWorkingSets("Leg Press", 10, 3),
			), ""},
		{"gym without cables",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "no cables", SessionDuration: 30, WorkoutFocus: "upper body", SpaceConstraints: "gym", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Seated Cable Row", 10, 3),
			), "cable"},
		{"gym without machines",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "no machines", SessionDuration: 30, WorkoutFocus: "legs", SpaceConstraints: "gym", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Leg Press", 10, 3),
			), "leg press"},
		{"free weights remain available if cables and machines are excluded",
			WorkoutGenerationToolInput{FitnessGoal: "hypertrophy", Equipment: "no cables or machines", SessionDuration: 45, WorkoutFocus: "pull", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Barbell Bent-Over Row", 8, 4),
				draftWithWorkingSets("Barbell Bicep Curl", 10, 5),
			), ""},
		{"gym without a bench",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "dumbbells, no bench", SessionDuration: 30, WorkoutFocus: "upper body", SpaceConstraints: "gym", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Dumbbell Bench Press", 10, 3),
			), "bench"},
		{"bench dip with bodyweight only",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "bodyweight", SessionDuration: 30, WorkoutFocus: "upper body", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Bench Dip", 10, 3),
			), "bench"},
		{"bench dip with bench available",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "bodyweight, bench", SessionDuration: 30, WorkoutFocus: "upper body", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Bench Dip", 10, 3),
			), ""},
		{"dumbbell bench press without bench",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "dumbbells, no bench", SessionDuration: 30, WorkoutFocus: "upper body", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Dumbbell Bench Press", 10, 3),
			), "bench"},
		{"dumbbell bench press with both available",
			WorkoutGenerationToolInput{FitnessGoal: "general fitness", Equipment: "bodyweight, bench, dumbbells", SessionDuration: 30, WorkoutFocus: "upper body", Injuries: "none"},
			validDraftWithExercises(
				draftWithWorkingSets("Dumbbell Bench Press", 10, 3),
			), ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assertWorkoutQuality(t, tt.input, tt.draft, tt.wantError)
		})
	}

	t.Run("negation scope", func(t *testing.T) {
		for _, tt := range []struct {
			context, term string
			unavailable   bool
		}{
			{"dumbbells or barbell, no bench", "barbell", false},
			{"dumbbells or barbell, no bench", "bench", true},
			{"no cables or machines", "cables", true},
			{"no cables or machines", "machines", true},
			{"no rack, barbell or bench", "rack", true},
			{"no rack, barbell or bench", "barbell", true},
			{"no rack, barbell or bench", "bench", true},
		} {
			if got := hasUnavailableEquipmentTerm(normalizeQualityText(tt.context), tt.term); got != tt.unavailable {
				t.Errorf("unavailable equipment %q in %q = %v, want %v", tt.term, tt.context, got, tt.unavailable)
			}
		}
	})
}

func TestWorkoutDraftQualityInjuries(t *testing.T) {
	tests := []struct {
		name      string
		input     WorkoutGenerationToolInput
		draft     *workout.CreateWorkoutRequest
		wantError string
	}{
		{"knee pain",
			WorkoutGenerationToolInput{FitnessGoal: "strength", Equipment: "full gym", SessionDuration: 45, WorkoutFocus: "legs", Injuries: "knee pain"},
			validDraftWithExercises(
				draftExercise("Back Squat", warmupSet(5), workingSet(5), workingSet(5), workingSet(5)),
				draftWithWorkingSets("Leg Press", 8, 3),
				draftWithWorkingSets("Hamstring Curl", 10, 2),
			), "injury"},
		{"negated knee pain and active shoulder pain",
			WorkoutGenerationToolInput{FitnessGoal: "strength", Equipment: "full gym", SessionDuration: 45, WorkoutFocus: "upper body", Injuries: "no knee pain but shoulder pain"},
			validDraftWithExercises(
				draftWithWorkingSets("Overhead Press", 5, 8),
			), "injury"},
		{"elbow irritation",
			WorkoutGenerationToolInput{FitnessGoal: "strength", Equipment: "dumbbells and bench", SessionDuration: 45, WorkoutFocus: "push", Injuries: "mild elbow irritation during deep pressing and skull crushers"},
			validDraftWithExercises(
				draftWithWorkingSets("Lying Dumbbell Triceps Extension", 10, 3),
			), "injury"},
		{"negated knee pain",
			WorkoutGenerationToolInput{FitnessGoal: "strength", Equipment: "full gym", SessionDuration: 45, WorkoutFocus: "legs", Injuries: "no knee pain"},
			validDraftWithExercises(
				draftWithWorkingSets("Back Squat", 5, 8),
			), ""},
		{"history of knee pain",
			WorkoutGenerationToolInput{FitnessGoal: "strength", Equipment: "full gym", SessionDuration: 45, WorkoutFocus: "legs", Injuries: "history of knee pain"},
			validDraftWithExercises(
				draftWithWorkingSets("Back Squat", 5, 8),
			), "injury"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assertWorkoutQuality(t, tt.input, tt.draft, tt.wantError)
		})
	}

	t.Run("back break idiom", func(t *testing.T) {
		cases := []struct {
			name, injuries string
			conflict       bool
		}{
			{"standalone idiom", "Coming back from a break.", false},
			{"first person idiom", "I'm coming back from a break", false},
			{"curly quotes and apostrophe", "“I’m coming back from a break.”", false},
			{"explicit first person", "I am coming back from a break", false},
			{"just the idiom", `"just coming back from a break"`, false},
			{"first person with fracture context", "I'm coming back from a break in my L4 vertebra", true},
			{"quoted idiom with added injury", `"just coming back from a break"; still dealing with a slipped disc`, true},
			{"explicitly negated back pain", "coming back from a break, no back pain", false},
			{"back pain", "back pain", true},
			{"active and negated cues", "coming back from a break; no back pain but back stiffness", true},
			{"fracture context", "coming back from a break in my L4 vertebra", true},
			{"disc context", "coming back from a break; still dealing with a slipped disc", true},
			{"unbounded phrase", "coming back from a breakthrough", true},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				input := WorkoutGenerationToolInput{Equipment: "full gym", SessionDuration: 30, WorkoutFocus: "pull", Injuries: tc.injuries}
				draft := validDraftWithExercises(draftExercise("Deadlift", workingSet(8)))
				wantError := ""
				if tc.conflict {
					wantError = "injury"
				}
				assertWorkoutQuality(t, input, draft, wantError)
			})
		}
	})
}

func assertWorkoutQuality(t *testing.T, input WorkoutGenerationToolInput, draft *workout.CreateWorkoutRequest, wantError string) {
	t.Helper()
	err := validateWorkoutDraftQuality(input, draft)
	if wantError == "" {
		if err != nil {
			t.Fatalf("validateWorkoutDraftQuality() error = %v, want nil", err)
		}
	} else if err == nil || !strings.Contains(err.Error(), wantError) {
		t.Fatalf("validateWorkoutDraftQuality() error = %v, want issue containing %q", err, wantError)
	}
}

func draftWithWorkingSets(name string, reps, count int) workout.ExerciseInput {
	sets := make([]workout.SetInput, count)
	for i := range sets {
		sets[i] = workingSet(reps)
	}
	return draftExercise(name, sets...)
}

func validDraftWithExercises(exercises ...workout.ExerciseInput) *workout.CreateWorkoutRequest {
	focus := "test"
	return &workout.CreateWorkoutRequest{
		Date:         "2026-04-20T12:00:00Z",
		WorkoutFocus: &focus,
		Exercises:    exercises,
	}
}

func draftExercise(name string, sets ...workout.SetInput) workout.ExerciseInput {
	return workout.ExerciseInput{Name: name, Sets: sets}
}

func warmupSet(reps int) workout.SetInput {
	return workout.SetInput{Reps: reps, SetType: "warmup"}
}

func workingSet(reps int) workout.SetInput {
	return workout.SetInput{Reps: reps, SetType: "working"}
}
