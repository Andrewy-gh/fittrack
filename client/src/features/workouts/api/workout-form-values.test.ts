import { expect, it } from "vitest";
import { transformToWorkoutFormValues } from "./workouts";
import type { WorkoutWorkoutWithSetsResponse } from "@/client";

it("preserves omitted, null and explicit date intent in edit payloads", () => {
  const row: WorkoutWorkoutWithSetsResponse = {
    workout_id: 1,
    workout_date: "2026-03-08T05:00:00Z",
    exercise_id: 2,
    exercise_name: "Pushups",
    set_id: 1,
    reps: 1,
    set_type: "working",
    volume: 0,
  };
  for (const intent of [
    undefined,
    null,
    { kind: "instant" },
    { kind: "calendar", date: "2026-03-08" },
  ] as const) {
    const payload = JSON.parse(
      JSON.stringify(transformToWorkoutFormValues([row], intent)),
    );
    if (intent === undefined) expect(payload).not.toHaveProperty("dateIntent");
    else expect(payload.dateIntent).toEqual(intent);
  }
});

it("preserves omitted, zero and positive weights when preparing an edit request", () => {
  const row: WorkoutWorkoutWithSetsResponse = {
    workout_id: 1,
    workout_date: "2026-10-08T12:00:00Z",
    exercise_id: 2,
    exercise_name: "Pushups",
    set_id: 1,
    reps: 10,
    set_type: "working",
    volume: 0,
  };
  const form = transformToWorkoutFormValues([
    row,
    { ...row, set_id: 2, weight: 0 },
    { ...row, set_id: 3, weight: 25 },
  ]);
  expect(form.exercises[0]?.sets.map((set) => set.weight)).toEqual([
    undefined,
    0,
    25,
  ]);
  expect(JSON.parse(JSON.stringify(form)).exercises[0].sets).toEqual([
    { reps: 10, setType: "working" },
    { reps: 10, setType: "working", weight: 0 },
    { reps: 10, setType: "working", weight: 25 },
  ]);
});

it("starts an empty form when no workout rows exist", () => {
  expect(transformToWorkoutFormValues([])).toEqual({
    date: expect.any(String),
    notes: "",
    exercises: [],
  });
});

it("rejects a missing row instead of replacing a workout with an empty form", () => {
  const rows: WorkoutWorkoutWithSetsResponse[] = [];
  rows.length = 1;
  expect(() => transformToWorkoutFormValues(rows)).toThrow(
    "Missing first workout row",
  );
});
