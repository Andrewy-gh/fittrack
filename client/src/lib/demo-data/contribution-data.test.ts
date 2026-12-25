import { QueryClient } from "@tanstack/react-query";
import { createWorkout } from "./storage";
import { getDemoContributionDataQueryOptions } from "./query-options";
import { describe, expect, it, vi } from "vitest";
import {
  buildDemoContributionData,
  type DemoContributionWorkout,
} from "@/lib/demo-data/contribution-data";

function workout(
  overrides: Partial<DemoContributionWorkout>,
): DemoContributionWorkout {
  return {
    id: 0,
    date: "",
    workout_focus: null,
    volume: 0,
    workingSetCount: 0,
    ...overrides,
  };
}

describe("demo contribution data", () => {
  it("groups stored calendar dates by selection, instants by viewer day, and legacy rows by timestamp prefix", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    localStorage.clear();
    try {
      const exercises = [
        {
          name: "Demo press",
          sets: [{ setType: "working" as const, reps: 8 }],
        },
      ];
      createWorkout({
        date: "2026-03-11T15:00:00Z",
        dateIntent: { kind: "calendar", date: "2026-03-12" },
        workoutFocus: "Tokyo",
        exercises,
      });
      createWorkout({
        date: "2026-03-12T02:00:00Z",
        dateIntent: { kind: "instant" },
        workoutFocus: "Instant",
        exercises,
      });
      createWorkout({
        date: "2026-03-12T02:00:00Z",
        workoutFocus: "Legacy",
        exercises,
      });
      const { days } = await new QueryClient().fetchQuery(
        getDemoContributionDataQueryOptions(),
      );
      expect(
        days?.map((d) => [d.date, d.workouts?.map((w) => w.focus)]),
      ).toEqual([
        ["2026-03-11", ["Instant"]],
        ["2026-03-12", ["Tokyo", "Legacy"]],
      ]);
      // The calendar needs the intent to avoid showing a made-up clock time.
      expect(days?.[1]?.workouts?.map((w) => w.dateIntent?.kind)).toEqual([
        "calendar",
        undefined,
      ]);
    } finally {
      localStorage.clear();
      vi.unstubAllEnvs();
    }
  });

  it("builds sorted contribution data from demo workouts", () => {
    const data = buildDemoContributionData([
      workout({
        id: 2,
        date: "2026-03-12T08:00:00.000Z",
        workout_focus: "Upper",
        volume: 3600,
        workingSetCount: 3,
      }),
      workout({
        id: 1,
        date: "2026-03-10T07:00:00.000Z",
        workout_focus: "Lower",
        volume: 2800,
        workingSetCount: 2,
      }),
      workout({
        id: 3,
        date: "2026-03-12T17:00:00.000Z",
        workout_focus: "Conditioning",
        volume: 1800,
        workingSetCount: 4,
      }),
    ]);

    expect(data).toEqual({
      days: [
        {
          date: "2026-03-10",
          count: 2,
          level: 1,
          workouts: [
            {
              id: 1,
              focus: "Lower",
              time: "2026-03-10T07:00:00.000Z",
              volume: 2800,
            },
          ],
        },
        {
          date: "2026-03-12",
          count: 7,
          level: 2,
          workouts: [
            {
              id: 2,
              focus: "Upper",
              time: "2026-03-12T08:00:00.000Z",
              volume: 3600,
            },
            {
              id: 3,
              focus: "Conditioning",
              time: "2026-03-12T17:00:00.000Z",
              volume: 1800,
            },
          ],
        },
      ],
    });
  });
});
