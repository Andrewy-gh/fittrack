import { queryClient } from "@/lib/api/api";
import { invalidateTrainingData } from "@/features/workouts/api/training-data-cache";
import { useMutation } from "@tanstack/react-query";
import type { ExerciseExerciseResponse } from "@/client";
import {
  getExercisesQueryOptions,
  getExercisesByIdQueryOptions,
  getExercisesByIdRecentSetsQueryOptions,
  getExercisesByIdMetricsHistoryQueryOptions,
  deleteExercisesByIdMutation,
  postExercisesMutation,
  patchExercisesByIdMutation,
  patchExercisesByIdHistorical1RmMutation,
  getExercisesQueryKey,
  getExercisesByIdQueryKey,
} from "@/client/@tanstack/react-query.gen";
import {
  deleteDemoExercisesByIdMutationWithMeta,
  patchDemoExercisesByIdMutation,
  postDemoExercisesMutation,
} from "@/lib/demo-data/query-options";

export type DbExercise = Pick<ExerciseExerciseResponse, "id" | "name"> & {
  goalId?: string;
};

export type ExerciseOption = {
  id: number | null; // null for manually created exercises, number for DB exercises
  name: string;
};

export function exercisesQueryOptions(userId?: string) {
  return getExercisesQueryOptions(
    userId ? { headers: { "x-fittrack-expected-user": userId } } : undefined,
  );
}

export function exerciseByIdQueryOptions(id: number) {
  return getExercisesByIdQueryOptions({ path: { id } });
}

export function recentExerciseSetsQueryOptions(id: number) {
  return getExercisesByIdRecentSetsQueryOptions({ path: { id } });
}

export function exerciseMetricsHistoryQueryOptions(id: number) {
  return getExercisesByIdMetricsHistoryQueryOptions({
    path: { id },
    query: {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    },
  });
}

function isMetricsHistoryQueryForExercise(
  value: unknown,
  exerciseId: number,
): boolean {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("_id" in value) ||
    value._id !== "getExercisesByIdMetricsHistory" ||
    !("path" in value) ||
    typeof value.path !== "object" ||
    value.path === null ||
    Array.isArray(value.path) ||
    !("id" in value.path)
  ) {
    return false;
  }

  return value.path.id === exerciseId;
}

function invalidateExerciseDetail(id: number) {
  queryClient.invalidateQueries({ queryKey: ["muscle-contributions"] });
  queryClient.invalidateQueries({
    queryKey: getExercisesQueryKey(),
  });
  queryClient.invalidateQueries({
    queryKey: getExercisesByIdQueryKey({ path: { id } }),
  });
}

export function useDeleteExerciseMutation(userId: string) {
  return useMutation({
    ...deleteExercisesByIdMutation({
      headers: { "x-fittrack-expected-user": userId },
    }),
    onMutate: () => userId,
    meta: { skipGlobalErrorHandler: true },
    onSuccess: (_, { path: { id } }, mutationUserId) => {
      queryClient.removeQueries({
        queryKey: getExercisesByIdQueryKey({ path: { id } }),
      });
      return invalidateTrainingData(mutationUserId);
    },
  });
}

export function useDeleteExerciseForModeMutation(
  isDemoMode: boolean,
  userId: string,
) {
  const apiMutation = useDeleteExerciseMutation(userId);
  const demoMutation = useMutation(deleteDemoExercisesByIdMutationWithMeta());

  return isDemoMode ? demoMutation : apiMutation;
}

/** Creates in the account, or in demo storage when signed out. */
export function useCreateExerciseMutation(userId?: string) {
  const apiMutation = useMutation({
    ...postExercisesMutation(
      userId ? { headers: { "x-fittrack-expected-user": userId } } : undefined,
    ),
    // A connection drop after the dialog's online check must not queue a write.
    networkMode: "always",
    retry: false,
    // The create dialog renders the error beside the name.
    meta: { skipGlobalErrorHandler: true },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: getExercisesQueryKey() }),
  });
  const demoMutation = useMutation({
    ...postDemoExercisesMutation(),
    networkMode: "always",
    meta: { skipGlobalErrorHandler: true },
  });

  return userId ? apiMutation : demoMutation;
}

export function useRenameExerciseMutation(isDemoMode: boolean) {
  const apiMutation = useMutation({
    ...patchExercisesByIdMutation(),
    meta: { skipGlobalErrorHandler: true },
    onSuccess: (_, { path: { id } }) => {
      invalidateExerciseDetail(id);
    },
    onError: () => {
      // The edit dialog renders duplicate-name errors inline and other errors as a toast.
    },
  });
  const demoMutation = useMutation({
    ...patchDemoExercisesByIdMutation(),
    meta: { skipGlobalErrorHandler: true },
    onError: () => {
      // The edit dialog owns the user-facing error message.
    },
  });

  return isDemoMode ? demoMutation : apiMutation;
}

export function useUpdateExerciseHistorical1RmMutation() {
  return useMutation({
    ...patchExercisesByIdHistorical1RmMutation(),
    meta: { skipGlobalErrorHandler: true },
    onSuccess: (_, { path: { id } }) => {
      // GET /exercises/{id} now carries historical_1rm fields; keep it fresh.
      queryClient.invalidateQueries({
        queryKey: getExercisesByIdQueryKey({ path: { id } }),
      });

      // Historical 1RM affects metrics-history intensity calculations.
      queryClient.invalidateQueries({
        predicate: (query) =>
          isMetricsHistoryQueryForExercise(query.queryKey?.[0], id),
      });
    },
  });
}
