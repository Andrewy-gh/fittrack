import { SetHistoryRow } from "@/features/workouts/components/set-history-row";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatWorkoutDay } from "@/features/workouts/utils/workout-day";
import { formatTime } from "@/lib/utils";
import type { ExerciseExerciseWithSetsResponse } from "@/client";

export type ExerciseWorkoutEntry = {
  workoutId: number;
  date: string;
  notes: string | null;
  sets: ExerciseExerciseWithSetsResponse[];
};

export interface ExerciseWorkoutCardsProps {
  workouts: ExerciseWorkoutEntry[];
}

export function ExerciseWorkoutCards({ workouts }: ExerciseWorkoutCardsProps) {
  if (workouts.length === 0) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          No workouts logged for this exercise yet.
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {workouts.map((workout) => {
        const exerciseReps = workout.sets.reduce(
          (sum, set) => sum + set.reps,
          0,
        );
        const exerciseVolume = workout.sets.reduce(
          (sum, set) => sum + set.volume,
          0,
        );
        return (
          <Card
            key={workout.workoutId}
            className="border-0 shadow-sm"
          >
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg font-semibold">
                    {formatWorkoutDay(
                      workout.date,
                      workout.sets[0]?.dateIntent,
                    )}
                  </CardTitle>
                  {workout.sets[0]?.dateIntent?.kind !== "calendar" && (
                    <div className="flex items-center gap-2 mt-1">
                      <p className="text-sm text-muted-foreground">
                        {formatTime(workout.date)}
                      </p>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-4 text-sm text-muted-foreground">
                  {exerciseReps > 0 && (
                    <>
                      <span>{exerciseReps} reps</span>
                      <span className="text-primary dark:text-brand-accent">
                        {exerciseVolume.toLocaleString()} vol
                      </span>
                    </>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {workout.notes && (
                <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-3 text-sm leading-6 text-muted-foreground">
                  {workout.notes}
                </div>
              )}
              {workout.sets.map((set, index) => (
                <SetHistoryRow
                  key={set.set_id}
                  set={set}
                  index={index}
                  lastInGroup={index === workout.sets.length - 1}
                />
              ))}
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
