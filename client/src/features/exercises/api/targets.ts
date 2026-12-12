import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getExerciseTargets, putExerciseTargetsById } from "@/client/sdk.gen";
import type { AssistantTarget } from "@/client/types.gen";
import "@/lib/api/client-config";

export function useExerciseTargets(userId?: string) {
  return useQuery({
    queryKey: ["exercise-targets", userId],
    enabled: !!userId,
    // Another device may have saved or cleared a goal since this screen closed.
    staleTime: 0,
    retry: false,
    meta: { skipGlobalErrorHandler: true },
    queryFn: async ({ signal }) => {
      if (!userId) throw new Error("Sign in to fetch targets");
      return (
        await getExerciseTargets({
          headers: { "x-fittrack-expected-user": userId },
          throwOnError: true,
          signal,
        })
      ).data;
    },
  });
}
export function useSaveTarget(userId: string, exerciseId: number) {
  const cache = useQueryClient();
  const queryKey = ["exercise-targets", userId];
  return useMutation({
    meta: { skipGlobalErrorHandler: true },
    mutationFn: async (body: AssistantTarget) =>
      (
        await putExerciseTargetsById({
          headers: { "x-fittrack-expected-user": userId },
          path: { id: exerciseId },
          body,
          throwOnError: true,
        })
      ).data,
    onSuccess: async (saved) => {
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(
        queryKey,
        (old: AssistantTarget[] | undefined) =>
          old && [...old.filter((t) => t.exerciseId !== exerciseId), saved],
      );
    },
    onSettled: () => cache.invalidateQueries({ queryKey }),
  });
}
export function targetSummary(t: AssistantTarget) {
  return (
    [
      t.weight != null ? `${t.weight} ${t.unit}` : null,
      t.reps != null ? `${t.reps} reps` : null,
      t.frequency != null ? `${t.frequency}x / week` : null,
    ]
      .filter(Boolean)
      .join(" • ") || null
  );
}
