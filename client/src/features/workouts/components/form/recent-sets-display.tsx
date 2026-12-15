import { SetHistoryRow } from "@/features/workouts/components/set-history-row";
import { Suspense } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChevronRight } from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { ExerciseRecentSetsResponse } from "@/client";
import { formatWorkoutDay } from "@/features/workouts/utils/workout-day";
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

  const sortedRecentSets = sortByExerciseAndSetOrder(recentSets);

  // Group sets by workout_date, preserving order
  const groupedSets = sortedRecentSets.reduce<
    Record<string, { date: string; sets: ExerciseRecentSetsResponse[] }>
  >((acc, set) => {
    const dateKey = `workout:${set.workout_id}`;
    if (!acc[dateKey]) {
      acc[dateKey] = {
        date: set.workout_date,
        sets: [],
      };
    }
    acc[dateKey].sets.push(set);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <h2 className="font-semibold text-xl tracking-tight text-foreground mb-4">
        Recent Sets
      </h2>
      {Object.entries(groupedSets).map(([dateKey, group]) => {
        return (
          <Card
            key={dateKey}
            className="border-0 shadow-sm"
          >
            <CardHeader>
              <CardTitle className="text-medium font-semibold">
                <Link
                  key={group.sets[0].workout_id}
                  to="/workouts/$workoutId"
                  params={{ workoutId: group.sets[0].workout_id }}
                  className="flex cursor-pointer items-center justify-between"
                >
                  {formatWorkoutDay(group.date, group.sets[0].dateIntent)}
                  <ChevronRight className="w-5 h-5 text-muted-foreground" />
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {group.sets.map((set, index) => (
                <SetHistoryRow
                  key={set.set_id}
                  set={set}
                  index={index}
                  lastInGroup={index === group.sets.length - 1}
                />
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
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
          <h2 className="font-semibold text-xl tracking-tight text-foreground mb-4">
            Recent Sets
          </h2>
          <InlineErrorFallback message="Failed to load recent sets" />
        </div>
      }
    >
      <Suspense
        fallback={
          <div className="space-y-4">
            <h2 className="font-semibold text-xl tracking-tight text-foreground mb-4">
              Recent Sets
            </h2>
            <div className="text-center py-8">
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
