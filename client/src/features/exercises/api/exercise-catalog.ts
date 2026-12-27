import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ExercisecatalogEntry,
  ExerciseExerciseDetailResponse,
  ExerciseExerciseResponse,
} from "@/client";
import {
  getExerciseCatalogQueryOptions,
  getExercisesByIdQueryKey,
  getExercisesQueryKey,
  putExercisesByIdCatalogMutation,
} from "@/client/@tanstack/react-query.gen";

/** Whether the catalog can be shown yet, or at all. */
export type ExerciseCatalogState =
  | { readonly status: "hidden" | "loading" }
  | { readonly status: "failed"; readonly retry: () => void }
  | {
      readonly status: "ready";
      readonly entries: readonly ExercisecatalogEntry[];
    };

/**
 * Load the catalog without blocking the screen that lists it.
 *
 * @param options - `isEnabled` is false where the catalog is not offered, such
 * as demo mode, which has no account to load it with.
 * @returns The current state. Being offline without a copy counts as failed.
 */
export function useExerciseCatalog({
  isEnabled,
}: {
  isEnabled: boolean;
}): ExerciseCatalogState {
  const query = useQuery({
    ...getExerciseCatalogQueryOptions(),
    enabled: isEnabled,
  });
  if (!isEnabled) return { status: "hidden" };
  if (query.data) return { status: "ready", entries: query.data };
  if (query.isError || query.fetchStatus === "paused")
    return { status: "failed", retry: () => void query.refetch() };
  return { status: "loading" };
}

/**
 * Link a saved exercise to a catalog entry, or remove its link.
 *
 * @returns The mutation. An empty `catalog_id` removes the link. It finishes
 * after every view of the exercise has been refreshed.
 */
export function useCatalogLinkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...putExercisesByIdCatalogMutation(),
    // Fail offline instead of saving a link after the user has moved on.
    networkMode: "always",
    retry: false,
    meta: { skipGlobalErrorHandler: true },
    onSuccess: async (_, { path, body }) => {
      const detailKey = getExercisesByIdQueryKey({ path });
      const listKey = getExercisesQueryKey();
      // The PUT returns 204. Show the saved link even if a refresh fails, and
      // cancel older requests first so they cannot overwrite it.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey, exact: true }),
        queryClient.cancelQueries({ queryKey: listKey }),
      ]);
      const selected = queryClient
        .getQueryData(getExerciseCatalogQueryOptions().queryKey)
        ?.find((entry) => entry.id === body.catalog_id);
      queryClient.setQueryData<ExerciseExerciseDetailResponse>(
        detailKey,
        (detail) =>
          detail && {
            ...detail,
            exercise: { ...detail.exercise, catalog: selected },
          },
      );
      queryClient.setQueriesData<ExerciseExerciseResponse[]>(
        { queryKey: listKey },
        (exercises) =>
          exercises?.map((exercise) =>
            exercise.id === path.id
              ? { ...exercise, catalog_id: body.catalog_id || null }
              : exercise,
          ),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["muscle-contributions"] }),
        queryClient.invalidateQueries({ queryKey: detailKey }),
        queryClient.invalidateQueries({ queryKey: listKey }),
      ]);
    },
  });
}
