import { requireEntry } from "@/test/require-entry";
import { transformToWorkoutFormValues } from "@/features/workouts/api/workouts";
import { buildWorkoutDraftFromHistory } from "@/features/workouts/utils/workout-insights";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  updateExercise,
  createWorkout,
  updateWorkout,
  getExerciseRecentSets,
  getExerciseDetail,
  getAllExercises,
  getAllWorkouts,
  getWorkoutById,
  initializeDemoData,
} from "./storage";
import { QueryClient } from "@tanstack/react-query";
import { getDemoWorkoutsByIdQueryOptions } from "./query-options";
import { recomputeDemoExerciseHistorical1Rm } from "./historical-1rm";
import { STORAGE_KEYS } from "./types";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

it("keeps classifications on original demo exercises only", () => {
  initializeDemoData();
  expect(getExerciseDetail(3).exercise.catalog?.id).toBe("Barbell_Deadlift");
  updateExercise(3, "My variation");
  expect(getExerciseDetail(3).exercise.catalog).toBeUndefined();
  updateExercise(3, "Deadlift");
  expect(getExerciseDetail(3).exercise.catalog).toBeUndefined();
});

function getInitialExercise(name: string) {
  initializeDemoData();
  const exercise = getAllExercises().find(
    (candidate) => candidate.name === name,
  );
  if (!exercise) throw new Error(`Missing initial demo exercise: ${name}`);
  return exercise;
}

it("loads a seeded workout when workout detail is the first demo request", async () => {
  localStorage.clear();
  const workout = await new QueryClient().fetchQuery(
    getDemoWorkoutsByIdQueryOptions(1),
  );
  expect(workout.sets).toContainEqual(
    expect.objectContaining({ workout_id: 1 }),
  );
});

it("offers a retryable explanation when demo storage is denied", () => {
  const denied = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
  expect(() => initializeDemoData()).toThrow(
    "Allow site storage or free device space",
  );
  denied.mockRestore();
  expect(() => initializeDemoData()).not.toThrow();
});

it("round-trips nullable generated workout inputs without losing demo sets", () => {
  const workout = {
    date: "2026-03-15T10:00:00Z",
    dateIntent: { kind: "calendar", date: "2026-03-16" },
    notes: null,
    workoutFocus: null,
    exercises: [
      {
        name: "Contract press",
        sets: [
          { reps: 10, weight: null, setType: "working" },
          { reps: 10, weight: 0, setType: "working" },
          { reps: 10, weight: 12.5, setType: "working" },
        ],
      },
    ],
  } satisfies import("@/client/types.gen").WorkoutCreateWorkoutHttpBody;
  expect(createWorkout(workout)).toEqual({ success: true });
  const saved = getAllWorkouts()[0];
  const exercise = getAllExercises()[0];
  if (!saved || !exercise) throw new Error("Missing saved demo workout");
  expect(saved.dateIntent).toEqual(workout.dateIntent);
  expect(getWorkoutById(saved.id).dateIntent).toEqual(workout.dateIntent);
  expect(getExerciseRecentSets(exercise.id)[0]?.dateIntent).toEqual(
    workout.dateIntent,
  );
  expect(getWorkoutById(saved.id).sets.map((set) => set.weight)).toEqual([
    undefined,
    0,
    12.5,
  ]);
  expect(getExerciseRecentSets(exercise.id).map((set) => set.weight)).toEqual([
    12.5,
    0,
    null,
  ]);
  expect(
    updateWorkout(saved.id, {
      ...workout,
      dateIntent: { kind: "instant" },
      notes: "",
      workoutFocus: "",
    }),
  ).toEqual({ success: true });
  expect(getWorkoutById(saved.id).dateIntent).toEqual({ kind: "instant" });
  expect(getWorkoutById(saved.id).sets.map((set) => set.weight)).toEqual([
    undefined,
    0,
    12.5,
  ]);
  expect(getAllWorkouts()[0]?.notes).toBe("");
});

it("returns the three latest exercise sets by workout date and descending set order", () => {
  vi.useFakeTimers();
  for (const [date, weights] of [
    ["2026-03-16T10:00:00Z", [100, 110]],
    ["2026-03-15T10:00:00Z", [80, 90]],
  ] as const) {
    createWorkout({
      date,
      exercises: [
        {
          name: "Press",
          sets: weights.map((weight) => ({
            reps: 5,
            weight,
            setType: "working",
          })),
        },
      ],
    });
    // Backdate the second workout despite logging it later.
    vi.advanceTimersByTime(1000);
  }
  const exercise = getAllExercises()[0];
  if (!exercise) throw new Error("Missing saved exercise");

  expect(
    getExerciseRecentSets(exercise.id).map(
      ({ weight, exercise_order, set_order }) => [
        weight,
        exercise_order,
        set_order,
      ],
    ),
  ).toEqual([
    [110, 1, 2],
    [100, 1, 1],
    [90, 1, 2],
  ]);
});

it("compares workout microseconds before falling back to set order", () => {
  for (const [date, weights] of [
    ["2026-03-16T06:00:00.123456-04:00", [110]],
    ["2026-03-16T10:00:00.123455Z", [80, 90]],
  ] as const) {
    createWorkout({
      date,
      exercises: [
        {
          name: "Press",
          sets: weights.map((weight) => ({
            reps: 5,
            weight,
            setType: "working",
          })),
        },
      ],
    });
  }
  const exercise = getAllExercises()[0];
  if (!exercise) throw new Error("Missing saved exercise");
  expect(
    getExerciseRecentSets(exercise.id).map(({ weight }) => weight),
  ).toEqual([110, 90, 80]);
});

it("uses the first exercise position and continuous set numbering across repeated exercises on create and edit", () => {
  const workout = {
    date: "2026-03-15T10:00:00Z",
    exercises: [
      {
        name: "Squat",
        sets: [
          { reps: 5, setType: "warmup" },
          { reps: 3, setType: "working" },
        ],
      },
      { name: "Press", sets: [{ reps: 5, setType: "working" }] },
      { name: "Squat", sets: [{ reps: 2, setType: "working" }] },
      { name: "Row", sets: [{ reps: 5, setType: "working" }] },
    ],
  } satisfies import("@/client/types.gen").WorkoutCreateWorkoutHttpBody;
  createWorkout(workout);
  const saved = getAllWorkouts()[0];
  if (!saved) throw new Error("Missing saved workout");
  const exercisePositions = () =>
    getWorkoutById(saved.id).sets.map((set) => [
      set.exercise_name,
      set.exercise_order,
      set.set_order,
    ]);

  const squat = getAllExercises().find(({ name }) => name === "Squat");
  if (!squat) throw new Error("Missing saved exercise");
  const recentSquats = () =>
    getExerciseRecentSets(squat.id).map((set) => [
      set.reps,
      set.exercise_order,
      set.set_order,
    ]);

  expect(exercisePositions()).toEqual([
    ["Squat", 1, 1],
    ["Squat", 1, 2],
    ["Squat", 1, 3],
    ["Press", 2, 1],
    ["Row", 3, 1],
  ]);
  expect(recentSquats()).toEqual([
    [2, 1, 3],
    [3, 1, 2],
    [5, 1, 1],
  ]);
  updateWorkout(saved.id, {
    ...workout,
    exercises: [
      requireEntry(workout.exercises[1]),
      requireEntry(workout.exercises[2]),
      requireEntry(workout.exercises[0]),
      requireEntry(workout.exercises[3]),
    ],
  });
  expect(exercisePositions()).toEqual([
    ["Press", 1, 1],
    ["Squat", 2, 1],
    ["Squat", 2, 2],
    ["Squat", 2, 3],
    ["Row", 3, 1],
  ]);
  expect(recentSquats()).toEqual([
    [3, 2, 3],
    [5, 2, 2],
    [2, 2, 1],
  ]);
  expect(
    getExerciseDetail(squat.id).sets.map((set) => [
      set.exercise_order,
      set.set_order,
    ]),
  ).toEqual([
    [2, 1],
    [2, 2],
    [2, 3],
  ]);
});

it("normalizes legacy repeated exercise positions without rewriting storage", () => {
  const date = "2026-03-16T10:00:00Z";
  createWorkout({ date, exercises: [] });
  const workout = getAllWorkouts()[0];
  if (!workout) throw new Error("Missing saved workout");
  const storedSets = JSON.stringify(
    [1, 2, 1, 3].map((exerciseId, index) => ({
      id: index + 1,
      exercise_id: exerciseId,
      workout_id: workout.id,
      weight: 100 + index,
      reps: 5,
      set_type: "working",
      exercise_order: index,
      set_order: 0,
      user_id: workout.user_id,
      created_at: date,
    })),
  );
  localStorage.setItem(STORAGE_KEYS.SETS, storedSets);
  expect(
    getWorkoutById(workout.id).sets.map((set) => [
      set.exercise_id,
      set.exercise_order,
      set.set_order,
    ]),
  ).toEqual([
    [1, 1, 1],
    [1, 1, 2],
    [2, 2, 1],
    [3, 3, 1],
  ]);
  expect(
    getExerciseRecentSets(1).map((set) => [set.weight, set.set_order]),
  ).toEqual([
    [102, 2],
    [100, 1],
  ]);
  expect(localStorage.getItem(STORAGE_KEYS.SETS)).toBe(storedSets);
});

describe("updateExercise", () => {
  it("should successfully update exercise name", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-15T09:00:00.000Z"));
    const exercise = getInitialExercise("Bench Press");
    vi.setSystemTime(new Date("2026-03-15T09:00:01.000Z"));
    const success = updateExercise(exercise.id, "Incline Bench Press");

    expect(success).toBe(true);

    const exercises = getAllExercises();
    const updated = exercises.find((ex) => ex.id === exercise.id);

    expect(updated).toBeDefined();
    expect(updated?.name).toBe("Incline Bench Press");
    expect(updated?.updated_at).not.toBe(exercise.updated_at);
  });

  it("should throw error when duplicate name exists", () => {
    const exercise1 = getInitialExercise("Barbell Squat");

    expect(() => {
      updateExercise(exercise1.id, "Deadlift");
    }).toThrow('Exercise name "Deadlift" already exists');
  });

  it.each(["deadlift", " Deadlift "])(
    "allows and preserves %j when only the existing name Deadlift is taken",
    (name) => {
      const exercise = getInitialExercise("Barbell Squat");

      expect(updateExercise(exercise.id, name)).toBe(true);
      expect(getExerciseDetail(exercise.id).exercise.name).toBe(name);
    },
  );

  it("defaults corrupt demo storage collections", () => {
    localStorage.setItem(
      STORAGE_KEYS.EXERCISES,
      JSON.stringify([{ id: 1, name: 123 }]),
    );
    localStorage.setItem(
      STORAGE_KEYS.WORKOUTS,
      JSON.stringify([{ id: "2", date: "2026-03-16" }]),
    );
    localStorage.setItem(
      STORAGE_KEYS.SETS,
      JSON.stringify([{ id: 3, set_type: "drop" }]),
    );

    expect(getAllExercises()).toEqual([]);
    expect(getAllWorkouts()).toEqual([]);
    expect(() => getWorkoutById(2)).toThrow("Workout not found");
  });

  it("defaults malformed historical 1rm map storage when reading exercise detail", () => {
    localStorage.setItem(
      STORAGE_KEYS.EXERCISES,
      JSON.stringify([
        {
          id: 1,
          name: "Bench Press",
          user_id: "demo-user",
          created_at: "2026-03-15T10:00:00.000Z",
          updated_at: "2026-03-15T10:00:00.000Z",
        },
      ]),
    );
    localStorage.setItem(STORAGE_KEYS.HISTORICAL_1RM, JSON.stringify(null));

    expect(getExerciseDetail(1).exercise.historical_1rm).toBeUndefined();
  });

  it("defaults malformed demo set storage when recomputing historical 1rm", () => {
    localStorage.setItem(
      STORAGE_KEYS.SETS,
      JSON.stringify({
        id: 3,
        exercise_id: 1,
        workout_id: 2,
        weight: 185,
        reps: 3,
        set_type: "working",
      }),
    );

    expect(recomputeDemoExerciseHistorical1Rm(1)).toBeNull();
  });
});

it("preserves carry and cardio measurements through demo history and edits", () => {
  initializeDemoData();
  const lift = {
    kind: "lift",
    seconds: 38,
    restSeconds: 72,
    restTargetSeconds: 90,
  } as const;
  const carry = {
    kind: "carry",
    seconds: 45,
    poundsPerHand: 50,
    distanceMeters: 40,
    restTargetSeconds: 60,
  } as const;
  const cardio = {
    kind: "cardio",
    seconds: 300,
    speedMph: 6,
    gradePercent: 0,
    restTargetSeconds: 45,
  } as const;
  const exercises = [
    {
      name: "Bench",
      sets: [
        { setType: "working" as const, reps: 8, weight: 135, timing: lift },
      ],
    },
    {
      name: "Farmer's Walk",
      sets: [{ setType: "timed" as const, reps: 0, timing: carry }],
    },
    {
      name: "Treadmill",
      sets: [{ setType: "timed" as const, reps: 0, timing: cardio }],
    },
  ];
  const date = "2026-11-19T09:00:00.000Z";
  createWorkout({ date, exercises, durationSeconds: 620, notes: "timed demo" });
  const id = getAllWorkouts().find((w) => w.notes === "timed demo")?.id;
  if (!id) throw new Error("Timed workout was not saved");
  const saved = getWorkoutById(id);
  expect(saved.durationSeconds).toBe(620);
  expect(saved.sets.map((s) => s.timing)).toEqual([lift, carry, cardio]);
  expect(saved.sets.map((s) => s.volume)).toEqual([1080, 0, 0]);
  const exerciseId = requireEntry(saved.sets[1]).exercise_id;
  expect(getExerciseRecentSets(exerciseId)[0]?.timing).toEqual(carry);
  expect(getExerciseDetail(exerciseId).sets[0]?.timing).toEqual(carry);
  const edit = transformToWorkoutFormValues(saved.sets);
  updateWorkout(id, { ...edit, notes: "updated notes" });
  expect(getWorkoutById(id).sets.map((s) => s.timing)).toEqual([
    lift,
    carry,
    cardio,
  ]);
  expect(getWorkoutById(id).durationSeconds).toBe(620);
  const repeated = buildWorkoutDraftFromHistory(saved.sets);
  expect(repeated.exercises.map((e) => e.sets.length)).toEqual([1, 0, 0]);
  expect(requireEntry(repeated.exercises[0]?.sets[0]).timing).toBeUndefined();
});
