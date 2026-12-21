import { SetHistory, SetTotals } from "./set-history";
import { Link } from "@tanstack/react-router";
import { sortByExerciseAndSetOrder } from "@/lib/utils";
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
        .map(([exerciseId, exercise]) => (
          <section
            key={exerciseId}
            className="border-t pt-2"
            data-testid="workout-detail-exercise-card"
          >
            <h3 className="text-lg font-semibold">
              <Link
                to="/exercises/$exerciseId"
                params={{ exerciseId: Number(exerciseId) }}
                className="inline-flex min-h-11 items-center rounded-sm hover:text-primary dark:hover:text-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [overflow-wrap:anywhere]"
              >
                {exercise.name}
              </Link>
            </h3>
            <SetTotals sets={exercise.sets} />
            <SetHistory
              sets={exercise.sets}
              label={exercise.name + " sets"}
            />
          </section>
        ))}
    </div>
  );
}
