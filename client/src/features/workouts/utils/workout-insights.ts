import {
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
  subWeeks,
} from "date-fns";
import type {
  WorkoutCreateWorkoutHttpBody,
  WorkoutWorkoutResponse,
  WorkoutWorkoutWithSetsResponse,
} from "@/client";
import { sortByExerciseAndSetOrder } from "@/lib/utils";

export type WorkoutConsistencySummary = {
  totalWorkouts: number;
  workoutsThisWeek: number;
  workoutsLastWeek: number;
  activeDaysThisMonth: number;
  averageWorkoutsPerWeek: number;
};

export function buildWorkoutDraftFromHistory(
  workout: WorkoutWorkoutWithSetsResponse[],
  now = new Date(),
): WorkoutCreateWorkoutHttpBody {
  const sortedWorkout = sortByExerciseAndSetOrder(workout);
  const groupedExercises = new Map<
    number,
    {
      name: string;
      order: number;
      sets: WorkoutCreateWorkoutHttpBody["exercises"][number]["sets"];
    }
  >();

  for (const set of sortedWorkout) {
    const exerciseId = set.exercise_id;
    const exerciseOrder = set.exercise_order ?? set.exercise_id ?? 0;

    if (!groupedExercises.has(exerciseId)) {
      groupedExercises.set(exerciseId, {
        name: set.exercise_name,
        order: exerciseOrder,
        sets: [],
      });
    }

    // Timed efforts are actual results, never carry them forward as completed sets.
    if (set.set_type === "timed") continue;
    groupedExercises.get(exerciseId)?.sets.push({
      reps: set.reps,
      weight: set.weight,
      setType:
        set.set_type === "warmup" || set.set_type === "working"
          ? set.set_type
          : "working",
    });
  }

  return {
    date: now.toISOString(),
    dateIntent: { kind: "instant" },
    notes: undefined,
    workoutFocus: sortedWorkout[0]?.workout_focus || undefined,
    exercises: Array.from(groupedExercises.values())
      .sort((left, right) => left.order - right.order)
      .map(({ name, sets }) => ({ name, sets })),
  };
}

export function getWorkoutConsistencySummary(
  workouts: Pick<WorkoutWorkoutResponse, "date" | "dateIntent">[],
  now = new Date(),
): WorkoutConsistencySummary {
  const currentWeekInterval = {
    start: startOfWeek(now, { weekStartsOn: 1 }),
    end: endOfWeek(now, { weekStartsOn: 1 }),
  };
  const previousWeekReference = subWeeks(now, 1);
  const previousWeekInterval = {
    start: startOfWeek(previousWeekReference, { weekStartsOn: 1 }),
    end: endOfWeek(previousWeekReference, { weekStartsOn: 1 }),
  };
  const currentMonthInterval = {
    start: startOfMonth(now),
    end: endOfMonth(now),
  };
  const rollingAverageStart = startOfWeek(subWeeks(now, 7), {
    weekStartsOn: 1,
  });

  const dayKey = (date: Date) => format(date, "yyyy-MM-dd");
  const days = workouts.map((w) =>
    w.dateIntent?.kind === "calendar" && w.dateIntent.date
      ? w.dateIntent.date
      : dayKey(new Date(w.date)),
  );
  const daysIn = ({ start, end }: { start: Date; end: Date }) => {
    const first = dayKey(start),
      last = dayKey(end);
    return days.filter((d) => d >= first && d <= last);
  };
  const workoutsThisWeek = daysIn(currentWeekInterval).length;
  const workoutsLastWeek = daysIn(previousWeekInterval).length;
  const activeDaysThisMonth = new Set(daysIn(currentMonthInterval)).size;
  const rollingStart = dayKey(rollingAverageStart);
  const workoutsInRollingWindow = days.filter((d) => d >= rollingStart).length;

  return {
    totalWorkouts: workouts.length,
    workoutsThisWeek,
    workoutsLastWeek,
    activeDaysThisMonth,
    averageWorkoutsPerWeek: Math.round((workoutsInRollingWindow / 8) * 10) / 10,
  };
}

export function formatWeekComparison(
  workoutsThisWeek: number,
  workoutsLastWeek: number,
): string {
  if (workoutsLastWeek === 0) {
    return workoutsThisWeek === 0
      ? "No workouts yet this week"
      : "First week back";
  }

  const difference = workoutsThisWeek - workoutsLastWeek;

  if (difference === 0) {
    return `Same as last week (${workoutsLastWeek})`;
  }

  if (difference > 0) {
    return `Up ${difference} from last week`;
  }

  return `${Math.abs(difference)} fewer than last week`;
}
