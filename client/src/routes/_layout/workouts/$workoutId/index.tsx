import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import { parseWorkoutRouteId } from "@/features/workouts/utils/workout-route-id";
import { getWorkoutByIdQueryOptions } from "@/features/workouts/api/workout-query-options";
import { WorkoutDetailEditable } from "@/features/workouts/components/workout-detail";
import { clearDemoData, initializeDemoData } from "@/lib/demo-data/storage";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_layout/workouts/$workoutId/")({
  staticData: { title: "Workout Details" },
  params: {
    parse: (params) => ({ workoutId: parseWorkoutRouteId(params.workoutId) }),
  },
  loader: async ({ context: { user, queryClient }, params: { workoutId } }) => {
    if (user) {
      clearDemoData();
    } else {
      initializeDemoData();
    }

    await queryClient.fetchQuery({
      ...getWorkoutByIdQueryOptions(user, workoutId),
      staleTime: 0,
    });
  },
  component: RouteComponent,
});

function WorkoutDetailSkeleton() {
  return (
    <main id="main-content">
      <div
        role="status"
        aria-label="Loading workout"
        className="max-w-2xl mx-auto space-y-6 px-4 pb-8"
      >
        <div className="flex flex-col gap-y-3 pt-4 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4">
          <div className="min-w-0">
            <div className="mb-2">
              <Skeleton className="h-8 w-44 md:h-9 md:w-52" />
            </div>
            <div className="mt-1">
              <Skeleton className="h-5 w-32 md:h-6" />
            </div>
          </div>
          <div className="flex min-h-8 flex-wrap items-center gap-2 sm:shrink-0">
            <Skeleton className="h-8 w-[4.25rem] md:w-[5.75rem]" />
            <Skeleton className="h-8 w-[3.125rem] md:w-[4.625rem]" />
            <Skeleton className="h-8 w-[4.125rem] md:w-[5.625rem]" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Card
              key={idx}
              className="gap-2 p-4"
            >
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-8 w-16" />
            </Card>
          ))}
        </div>
        <Card className="gap-3 p-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Card>
      </div>
    </main>
  );
}

function RouteComponent() {
  const { workoutId } = Route.useParams();
  const { user } = Route.useRouteContext();

  return (
    <Suspense
      key={JSON.stringify([user?.id ?? null, workoutId])}
      fallback={<WorkoutDetailSkeleton />}
    >
      <VerifiedWorkoutDetail
        user={user}
        workoutId={workoutId}
      />
    </Suspense>
  );
}

type DetailIdentity = { user: ApplicationUser | null; workoutId: number };

function VerifiedWorkoutDetail({ user, workoutId }: DetailIdentity) {
  const {
    data: workout,
    error,
    isFetching,
  } = useSuspenseQuery(getWorkoutByIdQueryOptions(user, workoutId));

  if (error) throw error;
  if (isFetching) return <WorkoutDetailSkeleton />;

  if (
    (workout.summary && workout.summary.id !== workoutId) ||
    workout.sets.some((row) => row.workout_id !== workoutId)
  ) {
    throw new Error("Workout not found");
  }

  return (
    <WorkoutDetailEditable
      workoutId={workoutId}
      workout={workout.sets}
      summary={workout.summary}
      durationSeconds={workout.durationSeconds}
      dateIntent={workout.dateIntent}
      recommendations={workout.recommendations}
    />
  );
}
