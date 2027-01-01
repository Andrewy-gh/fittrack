import { useMutation } from "@tanstack/react-query";
import { invalidateTrainingData } from "./training-data-cache";
import type { ApplicationUser } from "@/lib/application-user";
import { queryClient } from "@/lib/api/api";
import { isApiError } from "@/lib/errors";
import {
  getWorkoutsByIdQueryKey,
  getWorkoutsByIdQueryOptions,
  getWorkoutsNewWorkoutContextQueryOptions,
  getWorkoutsQueryOptions,
  getWorkoutsFocusValuesQueryOptions,
  getWorkoutsContributionDataQueryOptions,
  putWorkoutsByIdMutation,
  deleteWorkoutsByIdMutation,
} from "@/client/@tanstack/react-query.gen";
import { postWorkouts } from "@/client";
import type {
  WorkoutCreateWorkoutHttpBody,
  WorkoutExerciseInput,
  WorkoutDateIntent,
  WorkoutUpdateWorkoutRequest,
  WorkoutWorkoutWithSetsResponse,
} from "@/client";
import { sortByExerciseAndSetOrder } from "@/lib/utils";
import {
  deleteDemoWorkoutsByIdMutationWithMeta,
  postDemoWorkoutsMutation,
  putDemoWorkoutsByIdMutation,
} from "@/lib/demo-data/query-options";

export type WorkoutFocus = {
  name: string;
};

type WorkoutMutationUser = ApplicationUser | null;

// MARK: Get all
export function workoutsQueryOptions(userId?: string) {
  return getWorkoutsQueryOptions(
    userId ? { headers: { "x-fittrack-expected-user": userId } } : undefined,
  );
}

// MARK: Get one
export function workoutQueryOptions(id: number, userId?: string) {
  return getWorkoutsByIdQueryOptions({
    path: { id },
    headers: userId ? { "x-fittrack-expected-user": userId } : undefined,
  });
}

export function newWorkoutContextQueryOptions(userId?: string) {
  return getWorkoutsNewWorkoutContextQueryOptions(
    userId ? { headers: { "x-fittrack-expected-user": userId } } : undefined,
  );
}

// MARK: Get focus values
export function workoutsFocusValuesQueryOptions(userId?: string) {
  return getWorkoutsFocusValuesQueryOptions(
    userId ? { headers: { "x-fittrack-expected-user": userId } } : undefined,
  );
}

// MARK: Get contribution data
export function contributionDataQueryOptions(userId?: string) {
  return getWorkoutsContributionDataQueryOptions({
    headers: userId ? { "x-fittrack-expected-user": userId } : undefined,
    query: {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    },
  });
}

// MARK: Create
export function useSaveWorkoutMutation(userId: string) {
  return useMutation({
    mutationFn: async ({
      body,
      saveKey,
    }: {
      body: WorkoutCreateWorkoutHttpBody;
      /** Identifies the draft, so repeating an unconfirmed save is safe. */
      saveKey?: string;
    }) => {
      const { data } = await postWorkouts({
        body,
        headers: {
          "x-fittrack-expected-user": userId,
          ...(saveKey && { "Idempotency-Key": saveKey }),
        },
        throwOnError: true,
      });
      return data;
    },
    onMutate: () => userId,
    onSuccess: (_, _variables, mutationUserId) =>
      invalidateTrainingData(mutationUserId),
  });
}

export function useSaveWorkoutForUserMutation(user: WorkoutMutationUser) {
  const apiMutation = useSaveWorkoutMutation(user?.id ?? "");
  const demoMutation = useMutation(postDemoWorkoutsMutation());

  return user ? apiMutation : demoMutation;
}

// MARK: Update
export function useUpdateWorkoutMutation(userId: string) {
  return useMutation({
    ...putWorkoutsByIdMutation({
      headers: { "x-fittrack-expected-user": userId },
    }),
    onMutate: () => userId,
    onSuccess: (_, _variables, mutationUserId) =>
      invalidateTrainingData(mutationUserId),
    onError: (error, { path: { id } }) => {
      // Load the newer version, so discarding the rejected edits shows it.
      if (isApiError(error) && error.status === 409)
        void queryClient.invalidateQueries({
          queryKey: getWorkoutsByIdQueryKey({ path: { id } }),
        });
    },
  });
}

export function useUpdateWorkoutForUserMutation(user: WorkoutMutationUser) {
  const apiMutation = useUpdateWorkoutMutation(user?.id ?? "");
  const demoMutation = useMutation(putDemoWorkoutsByIdMutation());

  return user ? apiMutation : demoMutation;
}

// MARK: Delete
// Delete mutation without automatic error toasts (for manual error handling)
export function useDeleteWorkoutMutation(userId: string) {
  return useMutation({
    ...deleteWorkoutsByIdMutation({
      headers: { "x-fittrack-expected-user": userId },
    }),
    onMutate: () => userId,
    meta: { skipGlobalErrorHandler: true },
    onSuccess: (_, { path: { id } }, mutationUserId) => {
      queryClient.removeQueries({
        queryKey: getWorkoutsByIdQueryKey({ path: { id } }),
      });
      return invalidateTrainingData(mutationUserId);
    },
  });
}

export function useDeleteWorkoutForUserMutation(user: WorkoutMutationUser) {
  const apiMutation = useDeleteWorkoutMutation(user?.id ?? "");
  const demoMutation = useMutation(deleteDemoWorkoutsByIdMutationWithMeta());

  return user ? apiMutation : demoMutation;
}

// MARK: Utils
function groupSetsByExercise(
  sortedWorkouts: WorkoutWorkoutWithSetsResponse[],
): Map<number, { exercise: WorkoutExerciseInput; order: number }> {
  const exercisesMap = new Map<
    number,
    { exercise: WorkoutExerciseInput; order: number }
  >();

  for (const workout of sortedWorkouts) {
    const exerciseId = workout.exercise_id || 0;
    const exerciseOrder = workout.exercise_order ?? workout.exercise_id ?? 0;

    let exerciseEntry = exercisesMap.get(exerciseId);
    if (!exerciseEntry) {
      exerciseEntry = {
        exercise: {
          name: workout.exercise_name || "",
          sets: [],
        },
        order: exerciseOrder,
      };
      exercisesMap.set(exerciseId, exerciseEntry);
    }

    const setType = workout.set_type;
    if (setType !== "warmup" && setType !== "working" && setType !== "timed") {
      throw new Error(`Unexpected workout set type: ${setType}`);
    }

    exerciseEntry.exercise.sets.push({
      weight: workout.weight,
      timing: workout.timing,
      reps: workout.reps || 0,
      setType,
    });
  }

  return exercisesMap;
}

function extractOrderedExercises(
  exercisesMap: Map<number, { exercise: WorkoutExerciseInput; order: number }>,
): WorkoutExerciseInput[] {
  return Array.from(exercisesMap.values())
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.exercise);
}

export function transformToWorkoutFormValues(
  workouts: WorkoutWorkoutWithSetsResponse[],
  dateIntent?: WorkoutDateIntent | null,
): WorkoutUpdateWorkoutRequest {
  if (workouts.length === 0) {
    return {
      date: new Date().toISOString(),
      notes: "",
      exercises: [],
    };
  }

  const first = workouts[0];
  if (!first) throw new Error("Missing first workout row");
  const sortedWorkouts = sortByExerciseAndSetOrder(workouts);
  const exercisesMap = groupSetsByExercise(sortedWorkouts);
  const orderedExercises = extractOrderedExercises(exercisesMap);

  const result: WorkoutUpdateWorkoutRequest = {
    date: first.workout_date || new Date().toISOString(),
    notes: first.workout_notes || "",
    workoutFocus: first.workout_focus || undefined,
    exercises: orderedExercises,
  };
  if (dateIntent !== undefined) result.dateIntent = dateIntent;
  return result;
}
