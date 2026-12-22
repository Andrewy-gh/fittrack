import { describe, expect, it } from "vitest";
import type { WorkoutContributionDataResponse } from "@/client";
import {
  buildWorkoutVolumeChartData,
  getWorkoutSummary,
} from "@/features/analytics/utils/analytics-workouts";

function contributionDays(
  days: WorkoutContributionDataResponse["days"],
): WorkoutContributionDataResponse["days"] {
  return days;
}

describe("analytics workout helpers", () => {
  it("builds workout volume buckets for focus-filtered chart ranges", () => {
    const days = contributionDays([
      {
        date: "2026-03-21",
        count: 3,
        level: 1,
        workouts: [
          {
            id: 1,
            focus: "Push",
            time: "2026-03-21T08:00:00.000Z",
            volume: 1800,
          },
        ],
      },
      {
        date: "2026-03-22",
        count: 4,
        level: 1,
        workouts: [
          {
            id: 2,
            focus: "Pull",
            time: "2026-03-22T08:00:00.000Z",
            volume: 2200,
          },
        ],
      },
      {
        date: "2026-03-23",
        count: 5,
        level: 1,
        workouts: [
          {
            id: 3,
            focus: "Push",
            time: "2026-03-23T08:00:00.000Z",
            volume: 2600,
          },
        ],
      },
    ]);

    expect(
      buildWorkoutVolumeChartData(
        days,
        "W",
        "Push",
        new Date("2026-03-23T12:00:00.000Z"),
      ),
    ).toEqual([
      {
        x: "2026-03-17",
        date: "2026-03-17",
        focusType: undefined,
        value: 0,
      },
      {
        x: "2026-03-18",
        date: "2026-03-18",
        focusType: undefined,
        value: 0,
      },
      {
        x: "2026-03-19",
        date: "2026-03-19",
        focusType: undefined,
        value: 0,
      },
      {
        x: "2026-03-20",
        date: "2026-03-20",
        focusType: undefined,
        value: 0,
      },
      {
        x: "2026-03-21",
        date: "2026-03-21",
        focusType: undefined,
        value: 1800,
      },
      {
        x: "2026-03-22",
        date: "2026-03-22",
        focusType: undefined,
        value: 0,
      },
      {
        x: "2026-03-23",
        date: "2026-03-23",
        focusType: undefined,
        value: 2600,
      },
    ]);

    expect(
      buildWorkoutVolumeChartData(
        days,
        "M",
        "Push",
        new Date("2026-03-23T12:00:00.000Z"),
      ).every((point) => point.focusType === undefined),
    ).toBe(true);
  });

  it("adds focus types to all-focus daily workout volume buckets", () => {
    const days = contributionDays([
      {
        date: "2026-03-21",
        count: 7,
        level: 2,
        workouts: [
          {
            id: 1,
            focus: "Push",
            time: "2026-03-21T08:00:00.000Z",
            volume: 1800,
          },
          {
            id: 2,
            focus: "Pull",
            time: "2026-03-21T18:00:00.000Z",
            volume: 2200,
          },
        ],
      },
      {
        date: "2026-03-23",
        count: 5,
        level: 1,
        workouts: [
          {
            id: 3,
            focus: "Push",
            time: "2026-03-23T08:00:00.000Z",
            volume: 2600,
          },
        ],
      },
    ]);

    expect(
      buildWorkoutVolumeChartData(
        days,
        "W",
        undefined,
        new Date("2026-03-23T12:00:00.000Z"),
      ),
    ).toHaveLength(7);

    expect(
      buildWorkoutVolumeChartData(
        days,
        "W",
        undefined,
        new Date("2026-03-23T12:00:00.000Z"),
      ).filter((point) => point.value > 0),
    ).toEqual([
      {
        x: "2026-03-21",
        date: "2026-03-21",
        focusType: "Pull, Push",
        value: 4000,
      },
      {
        x: "2026-03-23",
        date: "2026-03-23",
        focusType: "Push",
        value: 2600,
      },
    ]);
  });

  it("omits focus types from weekly and monthly volume buckets", () => {
    const days = contributionDays([
      {
        date: "2026-03-16",
        count: 3,
        level: 1,
        workouts: [
          {
            id: 1,
            focus: "Push",
            time: "2026-03-16T08:00:00.000Z",
            volume: 1800,
          },
        ],
      },
      {
        date: "2026-03-17",
        count: 4,
        level: 1,
        workouts: [
          {
            id: 2,
            focus: "Pull",
            time: "2026-03-17T18:00:00.000Z",
            volume: 2200,
          },
        ],
      },
      {
        date: "2026-04-01",
        count: 5,
        level: 1,
        workouts: [
          {
            id: 3,
            focus: "Legs",
            time: "2026-04-01T08:00:00.000Z",
            volume: 2600,
          },
        ],
      },
    ]);

    expect(
      buildWorkoutVolumeChartData(
        days,
        "6M",
        undefined,
        new Date("2026-04-05T12:00:00.000Z"),
      ).filter((point) => point.value > 0),
    ).toEqual([
      {
        x: "2026-03-16",
        date: "2026-03-16",
        focusType: undefined,
        value: 4000,
      },
      {
        x: "2026-03-30",
        date: "2026-03-30",
        focusType: undefined,
        value: 2600,
      },
    ]);

    expect(
      buildWorkoutVolumeChartData(
        days,
        "Y",
        undefined,
        new Date("2026-04-05T12:00:00.000Z"),
      ).filter((point) => point.value > 0),
    ).toEqual([
      {
        x: "2026-03-01",
        date: "2026-03-01",
        focusType: undefined,
        value: 4000,
      },
      {
        x: "2026-04-01",
        date: "2026-04-01",
        focusType: undefined,
        value: 2600,
      },
    ]);

    for (const range of ["6M", "Y"] as const) {
      const pushBuckets = buildWorkoutVolumeChartData(
        days,
        range,
        "Push",
        new Date("2026-04-05T12:00:00.000Z"),
      ).filter((point) => point.value > 0);

      expect(pushBuckets).toHaveLength(1);
      expect(pushBuckets[0]?.focusType).toBeUndefined();
    }
  });

  it("builds a continuous yearly timeline back to the first workout month", () => {
    const chartData = buildWorkoutVolumeChartData(
      contributionDays([
        {
          date: "2024-01-15",
          count: 1,
          level: 1,
          workouts: [
            {
              id: 1,
              focus: "Push",
              time: "2024-01-15T08:00:00.000Z",
              volume: 1800,
            },
          ],
        },
      ]),
      "Y",
      undefined,
      new Date("2026-04-05T12:00:00.000Z"),
    );

    expect(chartData).toHaveLength(28);
    expect(chartData[0]).toEqual({
      x: "2024-01-01",
      date: "2024-01-01",
      focusType: undefined,
      value: 1800,
    });
    expect(chartData.at(-1)?.date).toBe("2026-04-01");
  });

  it("starts bounded-range timelines at the first workout while keeping their default visible spans", () => {
    const days = contributionDays([
      {
        date: "2025-01-15",
        count: 1,
        level: 1,
        workouts: [
          {
            id: 1,
            focus: "Push",
            time: "2025-01-15T08:00:00.000Z",
            volume: 1800,
          },
        ],
      },
    ]);
    const today = new Date("2026-04-05T12:00:00.000Z");

    expect(
      buildWorkoutVolumeChartData(days, "W", undefined, today)[0]?.date,
    ).toBe("2025-01-15");
    expect(
      buildWorkoutVolumeChartData(days, "M", undefined, today)[0]?.date,
    ).toBe("2025-01-15");
    expect(
      buildWorkoutVolumeChartData(days, "6M", undefined, today)[0]?.date,
    ).toBe("2025-01-13");
  });

  it("starts the yearly timeline at the first workout month for recent and filtered data", () => {
    const days = contributionDays([
      {
        date: "2026-03-15",
        count: 1,
        level: 1,
        workouts: [
          {
            id: 1,
            focus: "Pull",
            time: "2026-03-15T08:00:00.000Z",
            volume: 1800,
          },
        ],
      },
      {
        date: "2026-04-01",
        count: 1,
        level: 1,
        workouts: [
          {
            id: 2,
            focus: "Push",
            time: "2026-04-01T08:00:00.000Z",
            volume: 2200,
          },
        ],
      },
    ]);
    const today = new Date("2026-04-05T12:00:00.000Z");

    expect(
      buildWorkoutVolumeChartData(days, "Y", undefined, today),
    ).toHaveLength(2);
    expect(buildWorkoutVolumeChartData(days, "Y", "Push", today)[0]?.date).toBe(
      "2026-03-01",
    );
  });

  it("counts workouts from local Monday through today using the same source as the 30-day total", () => {
    const summary = getWorkoutSummary(
      [
        { date: "2026-03-08", count: 1 }, // Sunday belongs to the previous week.
        {
          date: "2026-03-09",
          count: 9,
          level: 2,
          workouts: [
            {
              id: 1,
              time: "2026-03-08T23:30:00.000Z", // The contribution day is Monday.
              volume: 1200,
            },
            {
              id: 2,
              time: "2026-03-10T17:00:00.000Z",
              volume: 1400,
            },
          ],
        },
        { date: "2026-03-10", count: 4, workouts: [] },
        { date: "2026-03-11", count: 1 }, // Today, without workout metadata.
        { date: "2026-03-12", count: 5 }, // Future workouts don't count yet.
      ],
      new Date(2026, 2, 11, 0, 15),
    );

    expect(summary).toEqual({
      totalWorkouts30d: 4,
      avgWorkoutsPerWeek: 0.9,
      workoutsThisWeek: 3,
      currentStreak: 2,
      longestStreak: 2,
    });
  });

  it("counts a week once even with multiple workouts and rest days", () => {
    const summary = getWorkoutSummary(
      [
        { date: "2026-03-05", count: 1 },
        { date: "2026-03-08", count: 1 },
        { date: "2026-03-10", count: 1 },
        { date: "2026-03-11", count: 2 },
        { date: "2026-03-12", count: 1 },
      ],
      new Date(2026, 2, 15, 12),
    );

    expect(summary).toEqual({
      totalWorkouts30d: 6,
      avgWorkoutsPerWeek: 1.4,
      workoutsThisWeek: 4,
      currentStreak: 2,
      longestStreak: 2,
    });
  });

  it("keeps the current streak until an empty Monday-start week finishes", () => {
    const days = [{ date: "2026-03-15", count: 1 }];

    expect(getWorkoutSummary(days, new Date(2026, 2, 22, 23))).toMatchObject({
      workoutsThisWeek: 0,
      currentStreak: 1,
      longestStreak: 1,
    });
    expect(getWorkoutSummary(days, new Date(2026, 2, 23))).toMatchObject({
      currentStreak: 0,
      longestStreak: 1,
    });
  });

  it("starts a new streak after a missed week without losing the longest run", () => {
    const days = ["2026-03-23", "2026-03-02", "2026-03-09"].map((date) => ({
      date,
      count: 1,
    }));

    expect(getWorkoutSummary(days, new Date(2026, 2, 24))).toMatchObject({
      currentStreak: 1,
      longestStreak: 2,
    });
  });

  it("uses the local contribution day, including across a Monday year boundary", () => {
    const days = [
      { date: "2025-12-28", count: 1 }, // Sunday
      {
        // Calendar-intent Monday even though its stored instant is Sunday.
        date: "2025-12-29",
        count: 0,
        workouts: [{ id: 1, time: "2025-12-28T23:30:00Z" }],
      },
      { date: "2026-01-01", count: 1 }, // Same week as Dec 29
      { date: "2026-01-05", count: 1 }, // Next Monday
    ];

    expect(getWorkoutSummary(days, new Date(2026, 0, 5, 0, 15))).toMatchObject({
      currentStreak: 3,
      longestStreak: 3,
    });
  });

  it("reports zero streaks without any workouts", () => {
    expect(getWorkoutSummary()).toEqual({
      totalWorkouts30d: 0,
      avgWorkoutsPerWeek: 0,
      workoutsThisWeek: 0,
      currentStreak: 0,
      longestStreak: 0,
    });
  });
});
