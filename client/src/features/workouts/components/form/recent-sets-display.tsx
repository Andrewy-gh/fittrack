import { WorkoutSetHistory } from "../workout-set-history";
import { Suspense } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { ExerciseRecentSetsResponse } from "@/client";
import { sortByExerciseAndSetOrder } from "@/lib/utils";
import type { ApplicationUser } from "@/lib/application-user";
import { getRecentExerciseSetsQueryOptions } from "@/features/exercises/api/exercise-query-options";
import {
  ErrorBoundary,
  InlineErrorFallback,
} from "@/components/error-boundary";

interface RecentSetsDisplayProps {
  exerciseId: number;
  user: ApplicationUser | null;
}

function RecentSetsDisplay({ exerciseId, user }: RecentSetsDisplayProps) {
  const { data: recentSets } = useSuspenseQuery(
    getRecentExerciseSetsQueryOptions(user, exerciseId),
  );

  if (recentSets.length === 0) {
    return null;
  }

  // The API returns the latest three sets, newest workout first. Order sets
  // within each workout so an older set #1 cannot jump ahead of today's #4.
  const groups = new Map<number, ExerciseRecentSetsResponse[]>();
  for (const set of recentSets) {
    const group = groups.get(set.workout_id);
    if (group) group.push(set);
    else groups.set(set.workout_id, [set]);
  }

  return (
    <section aria-label="Recent Sets">
      <h2 className="font-semibold text-lg">Recent Sets</h2>
      <div className="space-y-2">
        {Array.from(groups, ([workoutId, sets]) => (
          <WorkoutSetHistory
            key={workoutId}
            recent
            sets={sortByExerciseAndSetOrder(sets)}
          />
        ))}
      </div>
    </section>
  );
}
// MARK: Recent Susp.
// Helper component to wrap recent sets with proper error boundaries
export function RecentSets({
  exerciseId,
  user,
}: {
  exerciseId: number | null;
  user: ApplicationUser | null;
}) {
  if (!exerciseId) {
    return null;
  }

  return (
    <ErrorBoundary
      fallback={
        <div className="space-y-4">
          <h2 className="font-semibold text-lg">Recent Sets</h2>
          <InlineErrorFallback message="Failed to load recent sets" />
        </div>
      }
    >
      <Suspense
        fallback={
          <div className="space-y-4">
            <h2 className="font-semibold text-lg">Recent Sets</h2>
            <div className="py-2">
              <p className="text-muted-foreground text-sm">
                Loading recent sets...
              </p>
            </div>
          </div>
        }
      >
        <RecentSetsDisplay
          exerciseId={exerciseId}
          user={user}
        />
      </Suspense>
    </ErrorBoundary>
  );
}
