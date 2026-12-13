import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import { parseWorkoutRouteId } from "@/features/workouts/utils/workout-route-id";
import { getWorkoutByIdQueryOptions } from "@/features/workouts/api/workout-query-options";
import { WorkoutDetailEditable } from "@/features/workouts/components/workout-detail";
import { clearDemoData, initializeDemoData } from "@/lib/demo-data/storage";

export const Route = createFileRoute("/_layout/workouts/$workoutId/")({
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

function RouteComponent() {
  const { workoutId } = Route.useParams();
  const { user } = Route.useRouteContext();

  return (
    <Suspense key={JSON.stringify([user?.id ?? null, workoutId])}>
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
  if (isFetching) return null;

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
