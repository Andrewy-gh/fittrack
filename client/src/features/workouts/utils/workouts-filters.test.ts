import { requireEntry } from "@/test/require-entry";
import { describe, it, expect } from "vitest";
import type { WorkoutWorkoutResponse } from "@/client";
import {
  filterWorkoutsByFocus,
  getFocusAreas,
  paginateWorkouts,
  sortWorkoutsByDate,
} from "./workouts-filters";

const baseWorkout = {
  notes: undefined,
  updated_at: "2025-01-02T10:00:00Z",
  user_id: "user-1",
};

const workouts: WorkoutWorkoutResponse[] = [
  {
    id: 1,
    date: "2025-01-02T00:00:00Z",
    created_at: "2025-01-02T10:00:00Z",
    workout_focus: "Push",
    ...baseWorkout,
  },
  {
    id: 2,
    date: "2025-01-01T00:00:00Z",
    created_at: "2025-01-01T10:00:00Z",
    workout_focus: "Pull",
    ...baseWorkout,
  },
  {
    id: 3,
    date: "2025-01-03T00:00:00Z",
    created_at: "2025-01-03T10:00:00Z",
    workout_focus: undefined,
    ...baseWorkout,
  },
  {
    id: 4,
    date: "2025-01-04T00:00:00Z",
    created_at: "2025-01-04T10:00:00Z",
    workout_focus: "Push",
    ...baseWorkout,
  },
];

describe("workouts-filters", () => {
  it("returns unique sorted focus areas", () => {
    expect(getFocusAreas(workouts)).toEqual(["Pull", "Push"]);
  });

  it("orders backdated workouts by workout date with id as a stable tie-breaker before pagination", () => {
    const history: WorkoutWorkoutResponse[] = [
      {
        ...requireEntry(workouts[0]),
        id: 1,
        date: "2025-01-03T00:00:00Z",
        created_at: "2025-01-01T00:00:00Z",
      },
      {
        ...requireEntry(workouts[0]),
        id: 2,
        date: "2025-01-01T00:00:00Z",
        created_at: "2025-01-05T00:00:00Z",
      },
      {
        ...requireEntry(workouts[0]),
        id: 3,
        date: "2025-01-03T00:00:00Z",
        created_at: "2025-01-02T00:00:00Z",
      },
    ];
    const descending = sortWorkoutsByDate(history, "desc");
    expect(descending.map((workout) => workout.id)).toEqual([3, 1, 2]);
    expect(
      paginateWorkouts(descending, 2, 2).pagedWorkouts.map(
        (workout) => workout.id,
      ),
    ).toEqual([2]);
    expect(
      sortWorkoutsByDate(history, "asc").map((workout) => workout.id),
    ).toEqual([2, 1, 3]);
  });

  it("orders microseconds before applying the id tie-breaker and pagination", () => {
    const history = [
      {
        ...requireEntry(workouts[0]),
        id: 1,
        date: "2025-01-01T00:00:00.000900Z",
      },
      {
        ...requireEntry(workouts[0]),
        id: 2,
        date: "2025-01-01T01:00:00.000100+01:00",
      },
    ];
    expect(
      paginateWorkouts(sortWorkoutsByDate(history, "desc"), 1, 1)
        .pagedWorkouts[0]?.id,
    ).toBe(1);
    expect(sortWorkoutsByDate(history, "asc").map((item) => item.id)).toEqual([
      2, 1,
    ]);
  });

  it("filters, sorts, and paginates workouts", () => {
    const filtered = filterWorkoutsByFocus(workouts, "Push");
    const sorted = sortWorkoutsByDate(filtered, "asc");
    const result = paginateWorkouts(sorted, 1, 2);

    expect(sorted.map((workout) => workout.id)).toEqual([1, 4]);
    expect(result.totalPages).toBe(2);
    expect(result.currentPage).toBe(2);
    expect(result.pagedWorkouts.map((workout) => workout.id)).toEqual([4]);
  });
});
