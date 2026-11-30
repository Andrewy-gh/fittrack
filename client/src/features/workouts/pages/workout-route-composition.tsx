import { useSuspenseQuery, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { loadLunaDraft } from "@/features/workouts/utils/luna-workout-draft";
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
import { EditWorkoutPage } from "@/features/workouts/pages/edit-workout-page";
import {
  NewWorkoutPage,
  type WorkoutFormSearch,
} from "@/features/workouts/pages/new-workout-page";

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
    queryClient.query({
      ...getWorkoutByIdQueryOptions(user, workoutId),
      staleTime: Infinity,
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

export function NewWorkoutRouteComposition({
  user,
  search,
}: {
  user: WorkoutRouteUser;
  search: WorkoutFormSearch;
}) {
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
  }));

  const editorProps = {
    user,
    exercises,
    newWorkoutContext,
    workoutsFocus: toWorkoutFocus(workoutsFocusValues),
    search,
  };

  if (search.lunaDraft !== undefined) {
    return (
      <LunaWorkoutEditor
        key={JSON.stringify([user?.id, search.lunaDraft])}
        {...editorProps}
        draftId={search.lunaDraft}
      />
    );
  }
  return <NewWorkoutPage {...editorProps} />;
}

function LunaWorkoutEditor({
  draftId,
  ...editorProps
}: React.ComponentProps<typeof NewWorkoutPage> & { draftId: string }) {
  const { user } = editorProps;
  const [draft] = useState(() => (user ? loadLunaDraft(user.id) : null));
  if (!user || draft?.id !== draftId) {
    return (
      <main className="mx-auto max-w-lg space-y-3 px-4 py-6">
        <h1 className="text-xl font-semibold">Couldn’t open that Luna draft</h1>
        <p>The draft changed or was removed. No other workout was opened.</p>
        <Link
          to="/workouts"
          className="underline"
        >
          Back to Workouts
        </Link>
      </main>
    );
  }
  return (
    <NewWorkoutPage
      {...editorProps}
      lunaDraft={draft}
    />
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

  const workoutFormValues: WorkoutUpdateWorkoutRequest =
    transformToWorkoutFormValues(workout.sets);

  return (
    <EditWorkoutPage
      user={user}
      exercises={exercises}
      workout={workoutFormValues}
      workoutId={workoutId}
      workoutsFocus={toWorkoutFocus(workoutsFocusValues)}
      search={search}
    />
  );
}
