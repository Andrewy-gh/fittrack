import { type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { formatTime } from "@/lib/utils";
import type { WorkoutDateIntent } from "@/client";
import { formatWorkoutDay } from "../utils/workout-day";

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
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pt-4">
      <div className="min-w-0">
        <div className="mb-2">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
            {workoutDate ? formatWorkoutDay(workoutDate, dateIntent) : ""}
          </h1>
        </div>
        <div className="flex items-center gap-2 mt-1">
          <p className="text-sm md:text-base text-muted-foreground">
            {workoutDate ? formatTime(workoutDate) : ""}
          </p>
          {workoutFocus && (
            <>
              <span className="text-muted-foreground">&bull;</span>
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
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
