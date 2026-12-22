import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type {
  ExerciseExerciseWithSetsResponse,
  ExerciseRecentSetsResponse,
} from "@/client";
import { formatTime } from "@/lib/utils";
import { formatWorkoutDay } from "../utils/workout-day";
import { SetHistory, SetTotals } from "./set-history";

type WorkoutGroup =
  | { recent: true; sets: ExerciseRecentSetsResponse[] }
  | {
      recent?: false;
      sets: ExerciseExerciseWithSetsResponse[];
      notes: string | null;
    };

export function WorkoutSetHistory({ groups }: { groups: WorkoutGroup[] }) {
  const sessions = groups.flatMap((group) => {
    const first = group.sets[0];
    if (!first) return [];
    const date = formatWorkoutDay(first.workout_date, first.dateIntent);
    return [{ group, first, date }];
  });
  const dates = new Set<string>();
  const repeatedDates = new Set<string>();
  for (const { date } of sessions) {
    if (dates.has(date)) repeatedDates.add(date);
    dates.add(date);
  }
  return sessions.map(({ group, first, date }) => {
    const repeated = repeatedDates.has(date);
    const time =
      !group.recent && first.dateIntent?.kind !== "calendar"
        ? formatTime(first.workout_date)
        : null;
    const session = `${date}${time ? " " + time : ""}, workout ${first.workout_id}`;
    return (
      <section
        key={first.workout_id}
        className="border-t first:border-0"
      >
        <h3>
          <Link
            to="/workouts/$workoutId"
            params={{ workoutId: first.workout_id }}
            className="flex min-h-11 items-center justify-between gap-2 py-2 rounded-sm hover:text-primary dark:hover:text-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold">{date}</span>{" "}
              {time && (
                <>
                  <span className="text-xs text-muted-foreground">
                    {time}
                  </span>{" "}
                </>
              )}
              <span
                className={
                  repeated ? "text-xs text-muted-foreground" : "sr-only"
                }
              >
                Workout {first.workout_id}
              </span>
            </span>
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </Link>
        </h3>
        {!group.recent && (
          <>
            <SetTotals sets={group.sets} />
            {group.notes && (
              <p className="mb-3 border-l-2 pl-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {group.notes}
              </p>
            )}
          </>
        )}
        <SetHistory
          sets={group.sets}
          label={`Sets on ${session}`}
        />
      </section>
    );
  });
}
