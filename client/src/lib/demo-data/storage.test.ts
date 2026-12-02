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
  expect(getExerciseRecentSets(exercise.id)[0].dateIntent).toEqual(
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
      workout.exercises[1],
      workout.exercises[2],
      workout.exercises[0],
      workout.exercises[3],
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

  it("should return false when exercise not found", () => {
    const success = updateExercise(999, "Non-existent Exercise");
    expect(success).toBe(false);
  });

  it("should allow updating to the same name", () => {
    const exercise = getInitialExercise("Bench Press");

    const success = updateExercise(exercise.id, "Bench Press");
    expect(success).toBe(true);

    const exercises = getAllExercises();
    const updated = exercises.find((ex) => ex.id === exercise.id);
    expect(updated?.name).toBe("Bench Press");
  });

  it("reads valid persisted demo collections through storage APIs", () => {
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
    localStorage.setItem(
      STORAGE_KEYS.WORKOUTS,
      JSON.stringify([
        {
          id: 2,
          date: "2026-03-16",
          notes: "Heavy triples",
          workout_focus: "Upper",
          user_id: "demo-user",
          created_at: "2026-03-16T10:00:00.000Z",
          updated_at: "2026-03-16T10:00:00.000Z",
        },
      ]),
    );
    localStorage.setItem(
      STORAGE_KEYS.SETS,
      JSON.stringify([
        {
          id: 3,
          exercise_id: 1,
          workout_id: 2,
          weight: 185,
          reps: 3,
          set_type: "working",
          exercise_order: 0,
          set_order: 0,
          user_id: "demo-user",
          created_at: "2026-03-16T10:00:00.000Z",
        },
      ]),
    );

    expect(getAllExercises()).toEqual([
      {
        catalog_id: null,
        historical_1rm: null,
        historical_1rm_source_workout_id: null,
        historical_1rm_updated_at: null,
        id: 1,
        name: "Bench Press",
        user_id: "demo-user",
        created_at: "2026-03-15T10:00:00.000Z",
        updated_at: "2026-03-15T10:00:00.000Z",
      },
    ]);
    expect(getAllWorkouts()).toEqual([
      {
        id: 2,
        date: "2026-03-16",
        notes: "Heavy triples",
        workout_focus: "Upper",
        user_id: "demo-user",
        created_at: "2026-03-16T10:00:00.000Z",
        updated_at: "2026-03-16T10:00:00.000Z",
      },
    ]);
    expect(getWorkoutById(2).sets).toEqual([
      {
        workout_id: 2,
        workout_date: "2026-03-16",
        workout_notes: "Heavy triples",
        workout_focus: "Upper",
        set_id: 3,
        exercise_id: 1,
        exercise_name: "Bench Press",
        exercise_order: 1,
        set_order: 1,
        reps: 3,
        weight: 185,
        set_type: "working",
        volume: 555,
      },
    ]);
  });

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
