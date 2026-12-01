import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import type { WorkoutWorkoutDetailResponse } from "@/client";
import { parseWorkoutRouteId } from "@/features/workouts/utils/workout-route-id";
import {
  getWorkoutByIdQueryOptions,
  getWorkoutListQueryOptions,
} from "@/features/workouts/api/workout-query-options";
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

    const workout = await queryClient.fetchQuery({
      ...getWorkoutByIdQueryOptions(user, workoutId),
      staleTime: 0,
    });
    if (workout.sets.length === 0) {
      await queryClient.query(getWorkoutListQueryOptions(user));
    }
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

  if (workout.sets.length === 0) {
    return (
      <EmptyWorkoutDetail
        user={user}
        workoutId={workoutId}
        workout={workout}
      />
    );
  }
  if (workout.sets.some((row) => row.workout_id !== workoutId)) {
    throw new Error("Workout not found");
  }

  return (
    <WorkoutDetailEditable
      workoutId={workoutId}
      workout={workout.sets}
      dateIntent={workout.dateIntent}
      recommendations={workout.recommendations}
    />
  );
}

function EmptyWorkoutDetail({
  user,
  workoutId,
  workout,
}: DetailIdentity & { workout: WorkoutWorkoutDetailResponse }) {
  // Empty set results don't establish record identity; join the current owner's
  // live history instead of retaining a loader snapshot across refetches.
  const { data: history } = useSuspenseQuery(getWorkoutListQueryOptions(user));
  const summary = history.find((item) => item.id === workoutId);
  if (!summary) {
    throw new Error("Workout not found");
  }

  return (
    <WorkoutDetailEditable
      workoutId={workoutId}
      workout={workout.sets}
      recommendations={workout.recommendations}
      dateIntent={workout.dateIntent ?? summary.dateIntent}
      summary={summary}
    />
  );
}
