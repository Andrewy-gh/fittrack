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
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border bg-card px-3 py-2 shadow-sm"
          >
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
              {workout.workout_focus && (
                <Badge
                  variant="outline"
                  className="border-border bg-muted text-xs leading-snug whitespace-normal break-words text-left max-w-[220px] sm:max-w-[280px]"
                >
                  {workout.workout_focus.toUpperCase()}
                </Badge>
              )}
              <div className="flex items-center gap-2 text-sm text-muted-foreground whitespace-nowrap mt-1">
                <span>
                  {formatWorkoutDay(workout.date, workout.dateIntent)}
                </span>
                {time && (
                  <>
                    <span>•</span>
                    <span>{time}</span>
                  </>
                )}
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-muted-foreground" />
          </Link>
        );
      })}
    </div>
  );
}
