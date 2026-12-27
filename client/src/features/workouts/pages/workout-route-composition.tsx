import { useSuspenseQuery, type QueryClient } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  assistantCopyStorage,
  lunaDraftId,
  lunaWorkoutDraftStorage,
} from "@/lib/local-storage";
import type { ApplicationUser } from "@/lib/application-user";
import type { WorkoutUpdateWorkoutRequest } from "@/client";
import type { DbExercise } from "@/features/exercises/api/exercises";
import {
  transformToWorkoutFormValues,
  type WorkoutFocus,
} from "@/features/workouts/api/workouts";
import { getExerciseListQueryOptions } from "@/features/exercises/api/exercise-query-options";
import {
  getNewWorkoutContextQueryOptions,
  getWorkoutByIdQueryOptions,
  getWorkoutsFocusQueryOptions,
} from "@/features/workouts/api/workout-query-options";
import { initializeDemoData } from "@/lib/demo-data/storage";
import type {
  NewWorkoutFormSearch,
  WorkoutFormSearch,
} from "./new-workout-page";

const NewWorkoutPage = lazy(async () => ({
  default: (await import("./new-workout-page")).NewWorkoutPage,
}));
const EditWorkoutPage = lazy(async () => ({
  default: (await import("./edit-workout-page")).EditWorkoutPage,
}));

function WorkoutEditorSkeleton() {
  return (
    <main
      id="main-content"
      className="mx-auto max-w-2xl px-4 pb-8"
    >
      <span
        role="status"
        className="sr-only"
      >
        Loading workout editor…
      </span>
      <div
        className="space-y-6"
        aria-hidden="true"
      >
        <div className="flex items-center justify-between pt-6 pb-2">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-9 w-16" />
        </div>
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
        <Skeleton className="h-48" />
      </div>
    </main>
  );
}

type WorkoutRouteUser = ApplicationUser | null;

type WorkoutRouteLoaderContext = {
  queryClient: QueryClient;
  user: WorkoutRouteUser;
};

/** Resolve every query consumed by the new-workout route before navigation commits. */
export async function preloadNewWorkoutRouteData({
  queryClient,
  user,
}: WorkoutRouteLoaderContext) {
  if (!user) initializeDemoData();

  await Promise.all([
    queryClient.query({
      ...getExerciseListQueryOptions(user),
      staleTime: Infinity,
    }),
    queryClient.query({
      ...getNewWorkoutContextQueryOptions(user),
      staleTime: Infinity,
    }),
    queryClient.query({
      ...getWorkoutsFocusQueryOptions(user),
      staleTime: Infinity,
    }),
  ]);
}

/** Resolve the edit route's queries before returning its workout identifier. */
export async function preloadEditWorkoutRouteData({
  queryClient,
  user,
  workoutId,
}: WorkoutRouteLoaderContext & { workoutId: number }) {
  if (!user) initializeDemoData();

  await Promise.all([
    queryClient.fetchQuery({
      ...getWorkoutByIdQueryOptions(user, workoutId),
      staleTime: 0,
    }),
    queryClient.query({
      ...getExerciseListQueryOptions(user),
      staleTime: Infinity,
    }),
    queryClient.query({
      ...getWorkoutsFocusQueryOptions(user),
      staleTime: Infinity,
    }),
  ]);

  return { workoutId };
}

function toWorkoutFocus(workoutsFocusValues: string[]): WorkoutFocus[] {
  return workoutsFocusValues.map((name) => ({ name }));
}

type NewWorkoutRouteProps = {
  user: WorkoutRouteUser;
  search: NewWorkoutFormSearch;
};

export function NewWorkoutRouteComposition({
  user,
  search,
}: NewWorkoutRouteProps) {
  return (
    <NewWorkoutRouteSession
      key={`${user?.id ?? "demo"}:${search.assistantCopy ?? search.lunaDraft ?? "manual"}`}
      user={user}
      search={search}
    />
  );
}

function NewWorkoutRouteSession({ user, search }: NewWorkoutRouteProps) {
  // Storage admits a new editor session, but the mounted editor owns its draft
  // after that. A successful save retires storage before leaving the route.
  const [copy] = useState(() => {
    if (!user || !search.assistantCopy || search.lunaDraft) return;
    const storage = assistantCopyStorage(user.id, search.assistantCopy);
    return storage.load() ? storage : undefined;
  });
  const [lunaDraft] = useState(() => {
    if (!user || !search.lunaDraft) return null;
    const draft = lunaWorkoutDraftStorage.load(user.id);
    return draft && lunaDraftId(draft) === search.lunaDraft ? draft : null;
  });
  const { data: exercisesResponse } = useSuspenseQuery(
    getExerciseListQueryOptions(user),
  );
  const { data: newWorkoutContext } = useSuspenseQuery(
    getNewWorkoutContextQueryOptions(user),
  );
  const { data: workoutsFocusValues } = useSuspenseQuery(
    getWorkoutsFocusQueryOptions(user),
  );

  const exercises: DbExercise[] = exercisesResponse.map((exercise) => ({
    id: exercise.id,
    name: exercise.name,
    catalog_id: exercise.catalog_id,
    goalId:
      "goal_id" in exercise && typeof exercise.goal_id === "string"
        ? exercise.goal_id
        : undefined,
  }));

  if ((search.assistantCopy && !copy) || (search.lunaDraft && !lunaDraft)) {
    return (
      <Navigate
        to="/workouts"
        replace
      />
    );
  }

  return (
    <Suspense fallback={<WorkoutEditorSkeleton />}>
      <NewWorkoutPage
        draftStorage={copy}
        lunaEditor={
          user && lunaDraft ? { userId: user.id, draft: lunaDraft } : undefined
        }
        user={user}
        exercises={exercises}
        newWorkoutContext={newWorkoutContext}
        workoutsFocus={toWorkoutFocus(workoutsFocusValues)}
        search={search}
      />
    </Suspense>
  );
}

export function EditWorkoutRouteComposition({
  user,
  workoutId,
  search,
}: {
  user: WorkoutRouteUser;
  workoutId: number;
  search: WorkoutFormSearch;
}) {
  const { data: exercises } = useSuspenseQuery(
    getExerciseListQueryOptions(user),
  );
  const { data: workout } = useSuspenseQuery(
    getWorkoutByIdQueryOptions(user, workoutId),
  );
  const { data: workoutsFocusValues } = useSuspenseQuery(
    getWorkoutsFocusQueryOptions(user),
  );

  if (workout.sets.some((row) => row.workout_id !== workoutId)) {
    throw new Error("Workout not found");
  }
  if (workout.sets.length === 0) {
    return (
      <Navigate
        to="/workouts/$workoutId"
        params={{ workoutId }}
        replace
      />
    );
  }

  const workoutFormValues: WorkoutUpdateWorkoutRequest =
    transformToWorkoutFormValues(workout.sets, workout.dateIntent);
  workoutFormValues.durationSeconds = workout.durationSeconds;
  // Travels with the form values, so a background refetch cannot pair a newer
  // version with older edits. Demo workouts live in one browser and have none.
  if (user && workout.version)
    workoutFormValues.expectedVersion = workout.version;

  return (
    <Suspense fallback={<WorkoutEditorSkeleton />}>
      <EditWorkoutPage
        user={user}
        exercises={exercises}
        workout={workoutFormValues}
        workoutId={workoutId}
        workoutsFocus={toWorkoutFocus(workoutsFocusValues)}
        search={search}
      />
    </Suspense>
  );
}
