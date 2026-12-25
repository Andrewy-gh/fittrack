import { queryOptions } from "@tanstack/react-query";
import { getExercisesByIdAssessment } from "@/client/sdk.gen";
import type { WorkoutStrengthAssessment } from "@/client/types.gen";
import "@/lib/api/client-config";

/** Server-generated strength assessment. */
export type StrengthAssessment = WorkoutStrengthAssessment;

export function trainingAssessmentQueryOptions(
  userId: string,
  exerciseId: number,
  startDate: string,
  timezone: string,
) {
  return queryOptions({
    queryKey: ["training-assessment", userId, exerciseId, startDate, timezone],
    queryFn: async ({ signal }) => {
      const response = await getExercisesByIdAssessment({
        path: { id: exerciseId },
        query: { startDate, timezone },
        signal,
        throwOnError: true,
      });
      return response.data;
    },
  });
}
