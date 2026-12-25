package workout

import (
	"encoding/json"
	"io"
	"log/slog"
	"math"
	"testing"

	"github.com/go-playground/validator/v10"
)

// Whatever a client sends, a request that passes validation either fails with an
// error or keeps every set, in order, within the storage limits.
func FuzzWorkoutRequest(f *testing.F) {
	f.Add([]byte(`{"date":"2026-12-14T12:00:00Z","exercises":[{"name":"Squat","sets":[{"reps":5,"weight":102.5,"setType":"working"},{"reps":8,"setType":"warmup"}]}]}`))
	f.Add([]byte(`{"date":"2026-12-14T12:00:00-05:00","dateIntent":{"kind":"calendar","date":"2026-12-14"},"exercises":[{"name":"A","sets":[{"reps":1,"setType":"working"}]},{"name":"B","sets":[{"reps":2,"setType":"working"}]},{"name":"A","sets":[{"reps":3,"setType":"working"}]}]}`))
	f.Add([]byte(`{"date":"2026-12-14T12:00:00Z","exercises":[{"name":"Walk","sets":[{"reps":0,"setType":"timed","timing":{"kind":"cardio","seconds":600,"restTargetSeconds":60}}]}]}`))
	f.Add([]byte(`{"date":"2026-12-14T12:00:00Z","exercises":[{"name":"Squat","sets":[{"reps":2147483647,"weight":999999999.99,"setType":"working"}]}]}`))
	validate := validator.New()
	service := &WorkoutService{logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	f.Fuzz(func(t *testing.T, body []byte) {
		var request CreateWorkoutHTTPBody
		if json.Unmarshal(body, &request) != nil || validate.Struct(request) != nil {
			return
		}
		reformatted, err := service.transformCreateWithIntent(request.CreateWorkoutRequest, request.DateIntent)
		if err != nil {
			return
		}
		stored, err := convertToPGTypes(reformatted)
		if err != nil {
			return
		}

		byName := map[string][]SetInput{}
		for _, exercise := range request.Exercises {
			byName[exercise.Name] = append(byName[exercise.Name], exercise.Sets...)
		}
		if len(stored.Exercises) != len(byName) {
			t.Fatalf("stored %d exercises, want %d", len(stored.Exercises), len(byName))
		}
		seen := map[string]int{}
		for _, set := range stored.Sets {
			index := seen[set.ExerciseName]
			seen[set.ExerciseName]++
			sent := byName[set.ExerciseName]
			if index >= len(sent) || int(set.SetOrder) != index+1 {
				t.Fatalf("set %d of %q is out of order", set.SetOrder, set.ExerciseName)
			}
			if int(set.Reps) != sent[index].Reps || set.SetType != sent[index].SetType || set.Weight.Valid != (sent[index].Weight != nil) {
				t.Fatalf("set %d of %q changed: %+v from %+v", index+1, set.ExerciseName, set, sent[index])
			}
			if set.Weight.Valid {
				weight, err := set.Weight.Float64Value()
				if err != nil || weight.Float64 < 0 || math.Abs(weight.Float64-*sent[index].Weight) > 0.0501 {
					t.Fatalf("weight %v became %v (%v)", *sent[index].Weight, weight.Float64, err)
				}
			}
		}
		for name, sent := range byName {
			if seen[name] != len(sent) {
				t.Fatalf("%q kept %d of %d sets", name, seen[name], len(sent))
			}
		}
	})
}
