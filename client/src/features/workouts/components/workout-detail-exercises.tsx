import { SetHistoryRow } from "@/features/workouts/components/set-history-row";
import { Link } from "@tanstack/react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatWeight, sortByExerciseAndSetOrder } from "@/lib/utils";
import type { WorkoutWorkoutWithSetsResponse } from "@/client";

export interface WorkoutDetailExercisesProps {
  workout: WorkoutWorkoutWithSetsResponse[];
}

export function WorkoutDetailExercises({
  workout,
}: WorkoutDetailExercisesProps) {
  const sortedWorkouts = sortByExerciseAndSetOrder(workout);

  const exerciseGroups = sortedWorkouts.reduce<
    Record<
      number,
      { name: string; sets: WorkoutWorkoutWithSetsResponse[]; order: number }
    >
  >((acc, w) => {
    const exerciseId = w.exercise_id || 0;
    const exerciseOrder = w.exercise_order ?? w.exercise_id ?? 0;

    if (!acc[exerciseId]) {
      acc[exerciseId] = {
        name: w.exercise_name || "Unknown Exercise",
        sets: [],
        order: exerciseOrder,
      };
    }
    acc[exerciseId].sets.push(w);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-semibold">Exercises</h2>
      {Object.entries(exerciseGroups)
        .sort(([, a], [, b]) => a.order - b.order)
        .map(([exerciseId, exercise]) => {
          const exerciseReps = exercise.sets.reduce(
            (sum, set) => sum + (set.reps || 0),
            0,
          );
          const exerciseVolume = exercise.sets.reduce(
            (sum, set) => sum + (set.volume || 0),
            0,
          );

          return (
            <Card
              key={exerciseId}
              className="border-0 shadow-sm"
              data-testid="workout-detail-exercise-card"
            >
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg font-semibold">
                    <Link
                      to="/exercises/$exerciseId"
                      params={{ exerciseId: Number(exerciseId) }}
                    >
                      {exercise.name}
                    </Link>
                  </CardTitle>
                  <div className="flex items-center gap-4 text-sm text-muted-foreground">
                    {exerciseReps > 0 && (
                      <>
                        <span>{exerciseReps} reps</span>
                        <span className="text-primary dark:text-brand-accent">
                          {formatWeight(exerciseVolume)} vol
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {exercise.sets.map((set, index) => (
                  <SetHistoryRow
                    key={set.set_id}
                    set={set}
                    index={index}
                    lastInGroup={index === exercise.sets.length - 1}
                  />
                ))}
              </CardContent>
            </Card>
          );
        })}
    </div>
  );
}
