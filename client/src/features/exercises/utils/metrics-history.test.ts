import { describe, expect, it, vi } from "vitest";

import type { ExerciseExerciseWithSetsResponse } from "@/client";

import { computeDemoMetricsHistory } from "./metrics-history";

function set(
  overrides: Partial<ExerciseExerciseWithSetsResponse>,
): ExerciseExerciseWithSetsResponse {
  return {
    workout_id: 0,
    workout_date: "2026-03-01T08:00:00.000",
    set_type: "working",
    weight: 100,
    reps: 5,
    volume: 500,
    ...overrides,
  } as ExerciseExerciseWithSetsResponse;
}

describe("computeDemoMetricsHistory", () => {
  it("keeps same-day workouts as separate session points", () => {
    const points = computeDemoMetricsHistory([
      set({
        workout_id: 11,
        workout_date: "2026-03-24T08:00:00.000",
        weight: 100,
        reps: 5,
        volume: 500,
      }),
      set({
        workout_id: 22,
        workout_date: "2026-03-24T18:00:00.000",
        weight: 135,
        reps: 3,
        volume: 405,
      }),
    ]);

    expect(points).toHaveLength(2);
    expect(points.map((point) => point.workout_id)).toEqual([11, 22]);
    expect(points.map((point) => point.date)).toEqual([
      "2026-03-24",
      "2026-03-24",
    ]);
  });

  it("keeps every historical session available", () => {
    const points = computeDemoMetricsHistory([
      set({ workout_id: 11, workout_date: "2024-01-01T08:00:00.000" }),
      set({ workout_id: 22, workout_date: "2026-03-24T08:00:00.000" }),
    ]);

    expect(points.map((point) => point.workout_id)).toEqual([11, 22]);
  });

  it("dates each session by its chosen date, then by the viewer's day", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      const points = computeDemoMetricsHistory([
        set({ workout_id: 11, workout_date: "2026-03-12T02:00:00Z" }),
        set({
          workout_id: 22,
          workout_date: "2026-03-12T02:00:00Z",
          dateIntent: { kind: "calendar", date: "2026-03-12" },
        }),
      ]);

      expect(points.map((point) => point.date)).toEqual([
        "2026-03-11",
        "2026-03-12",
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
