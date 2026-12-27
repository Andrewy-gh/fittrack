import { Link } from "@tanstack/react-router";
import { Badge } from "@/components/ui/badge";
import { ChevronRight } from "lucide-react";
import { formatWorkoutDay, formatWorkoutTime } from "../utils/workout-day";
import type { WorkoutWorkoutResponse } from "@/client";

export interface RecentWorkoutsListProps {
  workouts: Array<WorkoutWorkoutResponse>;
}

export function RecentWorkoutsList({ workouts }: RecentWorkoutsListProps) {
  return (
    <div className="space-y-3">
      {workouts.map((workout) => {
        const time = formatWorkoutTime(workout.date, workout.dateIntent);
        return (
          <Link
            key={workout.id}
            to="/workouts/$workoutId"
            params={{
              workoutId: workout.id,
            }}
            data-testid="workout-card"
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[12px] rounded-xl border bg-card px-[12px] py-2 shadow-sm"
          >
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
              {workout.workout_focus && (
                <Badge
                  variant="outline"
                  className="max-w-[min(100%,220px)] border-border bg-muted text-left text-xs leading-snug whitespace-normal wrap-anywhere sm:max-w-[min(100%,280px)]"
                >
                  {workout.workout_focus.toUpperCase()}
                </Badge>
              )}
              <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-muted-foreground not-first:ml-auto not-first:justify-end not-first:text-right">
                <span className="wrap-anywhere">
                  {formatWorkoutDay(workout.date, workout.dateIntent)}
                </span>
                {time && (
                  <span className="inline-flex min-w-0 items-baseline gap-2 wrap-anywhere">
                    <span aria-hidden="true">•</span>
                    <span>{time}</span>
                  </span>
                )}
              </div>
            </div>
            <ChevronRight
              aria-hidden="true"
              className="size-[20px] text-muted-foreground"
            />
          </Link>
        );
      })}
    </div>
  );
}
