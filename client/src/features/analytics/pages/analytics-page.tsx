import {
  keepPreviousData,
  useQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ApplicationUser } from "@/lib/application-user";

import { AnalyticsDashboard } from "@/features/analytics/components/analytics-dashboard";
import {
  getExerciseDetailQueryOptions,
  getExerciseListQueryOptions,
} from "@/features/exercises/api/exercise-query-options";
import {
  getWorkoutContributionQueryOptions,
  getWorkoutsFocusQueryOptions,
} from "@/features/workouts/api/workout-query-options";

type AnalyticsPageProps = {
  exerciseId?: number;
  assessmentWeek?: string;
  user: ApplicationUser | null;
};

export function AnalyticsPage({
  exerciseId,
  assessmentWeek,
  user,
}: AnalyticsPageProps) {
  const navigate = useNavigate({ from: "/analytics" });
  const isDemoMode = !user;

  const { data: exercises } = useSuspenseQuery(
    getExerciseListQueryOptions(user),
  );

  const selectedExerciseId =
    exerciseId && exercises.some((exercise) => exercise.id === exerciseId)
      ? exerciseId
      : exercises[0]?.id;

  const exerciseDetailQuery = useQuery({
    ...getExerciseDetailQueryOptions(user, selectedExerciseId ?? 0),
    enabled: Boolean(selectedExerciseId),
    placeholderData: keepPreviousData,
  });

  const workoutContributionQuery = useQuery(
    getWorkoutContributionQueryOptions(user),
  );
  const workoutFocusValuesQuery = useQuery(getWorkoutsFocusQueryOptions(user));

  return (
    <AnalyticsDashboard
      isLoadingExercises={false}
      exercises={exercises}
      selectedExerciseId={selectedExerciseId}
      onSelectExercise={(id) =>
        navigate({
          search: (prev) => ({ ...prev, exerciseId: id }),
          resetScroll: false,
        })
      }
      isLoadingDetails={
        exerciseDetailQuery.isLoading ||
        (isDemoMode && exerciseDetailQuery.isPlaceholderData)
      }
      exerciseSets={
        exerciseDetailQuery.isPlaceholderData
          ? undefined
          : exerciseDetailQuery.data?.sets
      }
      isDemoMode={isDemoMode}
      userId={user?.id}
      assessmentWeek={assessmentWeek}
      workoutContributionData={workoutContributionQuery.data}
      workoutFocusValues={workoutFocusValuesQuery.data ?? []}
    />
  );
}
