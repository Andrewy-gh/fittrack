import { WorkoutSetHistory } from "@/features/workouts/components/workout-set-history";
import { Card, CardContent } from "@/components/ui/card";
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
    <div className="space-y-3">
      {workouts.map((workout) => (
        <WorkoutSetHistory
          key={workout.workoutId}
          sets={workout.sets}
          notes={workout.notes}
        />
      ))}
    </div>
  );
}
