import { type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import type { WorkoutDateIntent } from "@/client";
import { formatWorkoutDay, formatWorkoutTime } from "../utils/workout-day";

export interface WorkoutDetailHeaderProps {
  workoutDate?: string;
  dateIntent?: WorkoutDateIntent | null;
  workoutFocus?: string | null;
  actions?: ReactNode;
}

export function WorkoutDetailHeader({
  workoutDate,
  dateIntent,
  workoutFocus,
  actions,
}: WorkoutDetailHeaderProps) {
  const time = workoutDate && formatWorkoutTime(workoutDate, dateIntent);
  return (
    <div className="flex flex-col gap-y-3 pt-4 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4">
      <div className="min-w-0">
        <div className="mb-2">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
            {workoutDate ? formatWorkoutDay(workoutDate, dateIntent) : ""}
          </h1>
        </div>
        <div className="flex items-center gap-2 mt-1">
          {time && (
            <p className="text-sm md:text-base text-muted-foreground">{time}</p>
          )}
          {workoutFocus && (
            <>
              {time && <span className="text-muted-foreground">&bull;</span>}
              <Badge
                variant="outline"
                className="border-border bg-muted text-xs"
              >
                {workoutFocus.toUpperCase()}
              </Badge>
            </>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex min-h-8 flex-wrap items-center gap-2 sm:shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}
