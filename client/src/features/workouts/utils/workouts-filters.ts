import type { WorkoutWorkoutResponse } from "@/client";

export function getFocusAreas(workouts: WorkoutWorkoutResponse[]): string[] {
  return Array.from(
    new Set(
      workouts
        .map((workout) => workout.workout_focus)
        .filter((focus): focus is string => !!focus),
    ),
  ).sort((a, b) => a.localeCompare(b));
}

export function filterWorkoutsByFocus(
  workouts: WorkoutWorkoutResponse[],
  focusArea: string,
): WorkoutWorkoutResponse[] {
  if (!focusArea || focusArea === "all") {
    return workouts;
  }

  return workouts.filter((workout) => workout.workout_focus === focusArea);
}

/** Compares workout instants at PostgreSQL's microsecond precision. */
export function compareWorkoutDates(a: string, b: string): number {
  // Date normalizes offsets but truncates the fraction to milliseconds.
  const fraction = (date: string) => {
    const digits = date.match(/\.(\d+)/)?.[1] ?? "";
    return Number(digits.padEnd(6, "0").slice(3, 6));
  };
  return (
    new Date(a).getTime() - new Date(b).getTime() || fraction(a) - fraction(b)
  );
}

export function sortWorkoutsByDate(
  workouts: WorkoutWorkoutResponse[],
  sortOrder: "asc" | "desc",
): WorkoutWorkoutResponse[] {
  const direction = sortOrder === "asc" ? 1 : -1;

  return [...workouts].sort(
    (a, b) => (compareWorkoutDates(a.date, b.date) || a.id - b.id) * direction,
  );
}

type PaginatedWorkouts = {
  pagedWorkouts: WorkoutWorkoutResponse[];
  totalPages: number;
  currentPage: number;
};

export function paginateWorkouts(
  workouts: WorkoutWorkoutResponse[],
  itemsPerPage: number,
  page: number | undefined,
): PaginatedWorkouts {
  const safeItemsPerPage = itemsPerPage > 0 ? itemsPerPage : 10;
  const totalPages = Math.max(1, Math.ceil(workouts.length / safeItemsPerPage));
  const currentPage = Math.min(Math.max(1, page ?? 1), totalPages);
  const startIndex = (currentPage - 1) * safeItemsPerPage;

  return {
    pagedWorkouts: workouts.slice(startIndex, startIndex + safeItemsPerPage),
    totalPages,
    currentPage,
  };
}
