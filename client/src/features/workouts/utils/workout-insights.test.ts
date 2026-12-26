import { describe, expect, it, vi } from "vitest";
import {
  buildWorkoutDraftFromHistory,
  formatWeekComparison,
  getWorkoutConsistencySummary,
} from "./workout-insights";

describe("workout-insights", () => {
  it("builds a new workout draft from existing workout structure", () => {
    const draft = buildWorkoutDraftFromHistory(
      [
        {
          workout_id: 10,
          workout_date: "2026-03-03T10:00:00.000Z",
          workout_focus: "Upper",
          exercise_id: 2,
          exercise_name: "Incline Bench",
          exercise_order: 2,
          set_id: 20,
          set_order: 1,
          reps: 8,
          weight: 155,
          set_type: "working",
          volume: 1240,
        },
        {
          workout_id: 10,
          workout_date: "2026-03-03T10:00:00.000Z",
          workout_focus: "Upper",
          exercise_id: 1,
          exercise_name: "Bench Press",
          exercise_order: 1,
          set_id: 10,
          set_order: 1,
          reps: 5,
          weight: 205,
          set_type: "working",
          volume: 1025,
        },
      ],
      new Date("2026-03-13T08:00:00.000Z"),
    );

    expect(draft).toEqual({
      date: "2026-03-13T08:00:00.000Z",
      dateIntent: { kind: "instant" },
      notes: undefined,
      workoutFocus: "Upper",
      exercises: [
        {
          name: "Bench Press",
          sets: [{ reps: 5, weight: 205, setType: "working" }],
        },
        {
          name: "Incline Bench",
          sets: [{ reps: 8, weight: 155, setType: "working" }],
        },
      ],
    });
  });
  it("computes supportive consistency summaries", () => {
    const summary = getWorkoutConsistencySummary(
      [
        { date: "2026-03-02T12:00:00.000Z" },
        { date: "2026-03-03T12:00:00.000Z" },
        {
          date: "2026-03-01T12:00:00.000Z",
          dateIntent: { kind: "calendar", date: "2026-03-12" },
        },
        { date: "2026-03-12T12:00:00.000Z" },
      ],
      new Date("2026-03-13T12:00:00.000Z"),
    );

    expect(summary).toEqual({
      totalWorkouts: 4,
      workoutsThisWeek: 2,
      workoutsLastWeek: 2,
      activeDaysThisMonth: 3,
      averageWorkoutsPerWeek: 0.5,
    });
  });

  it("counts a Tokyo calendar Monday separately from two timestamps on the viewer's Sunday", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      const date = "2026-03-08T15:00:00Z";
      const summary = getWorkoutConsistencySummary(
        [
          { date, dateIntent: { kind: "calendar", date: "2026-03-09" } },
          { date, dateIntent: { kind: "instant" } },
          { date: "2026-03-09T02:00:00Z" },
        ],
        new Date("2026-03-09T18:00:00Z"),
      );
      expect(summary).toMatchObject({
        workoutsThisWeek: 1,
        workoutsLastWeek: 2,
        activeDaysThisMonth: 2,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps a day saved without a time on that day", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      expect(
        getWorkoutConsistencySummary(
          [{ date: "2026-03-09" }],
          new Date("2026-03-09T18:00:00Z"),
        ),
      ).toMatchObject({ workoutsThisWeek: 1, workoutsLastWeek: 0 });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("formats a neutral week comparison message", () => {
    expect(formatWeekComparison(3, 1)).toBe("Up 2 from last week");
    expect(formatWeekComparison(1, 3)).toBe("2 fewer than last week");
    expect(formatWeekComparison(0, 0)).toBe("No workouts yet this week");
  });
});
