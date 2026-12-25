import { queryOptions } from "@tanstack/react-query";
import { getAnalyticsMuscleContributions } from "@/client/sdk.gen";
import type { WorkoutMuscleContributions } from "@/client/types.gen";
import "@/lib/api/client-config";

/** Server-generated muscle contribution summary. */
export type MuscleContributions = WorkoutMuscleContributions;
export function muscleContributionsQueryOptions(
  userId: string,
  startDate: string,
  timezone: string,
) {
  return queryOptions({
    queryKey: ["muscle-contributions", userId, startDate, timezone],
    queryFn: async ({ signal }) => {
      const response = await getAnalyticsMuscleContributions({
        query: { startDate, timezone },
        signal,
        throwOnError: true,
      });
      return response.data;
    },
  });
}
