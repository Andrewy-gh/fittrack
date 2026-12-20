import { TrainingAssessment } from "@/features/analytics/components/training-assessment";
import { featureFlags } from "@/lib/feature-flags";
import { useLayoutEffect, useMemo, useRef } from "react";

import type {
  ExerciseExerciseResponse,
  ExerciseExerciseWithSetsResponse,
  WorkoutContributionDataResponse,
} from "@/client";
import { ExerciseMetricCharts } from "@/features/exercises/components/exercise-metric-charts";
import { GenericCombobox } from "@/components/generic-combobox";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkoutContributionGraph } from "@/features/workouts/components/workout-contribution-graph";
import { getWorkoutSummary } from "@/features/analytics/utils/analytics-workouts";
import { AnalyticsSummaryCards } from "@/features/analytics/components/analytics-summary-cards";
import { WorkoutVolumeChart } from "@/features/analytics/components/workout-volume-chart";

export interface AnalyticsDashboardProps {
  isLoadingExercises: boolean;
  exercises: ExerciseExerciseResponse[];
  selectedExerciseId?: number;
  onSelectExercise: (id: number) => void;
  isLoadingDetails: boolean;
  exerciseSets?: ExerciseExerciseWithSetsResponse[];
  isDemoMode: boolean;
  userId?: string;
  assessmentWeek?: string;
  workoutContributionData?: WorkoutContributionDataResponse;
  workoutFocusValues?: string[];
}

export function AnalyticsDashboard({
  isLoadingExercises,
  exercises,
  selectedExerciseId,
  onSelectExercise,
  isLoadingDetails,
  exerciseSets = [],
  isDemoMode,
  userId,
  assessmentWeek,
  workoutContributionData,
  workoutFocusValues = [],
}: AnalyticsDashboardProps) {
  const pendingScrollPosition = useRef<{ x: number; y: number } | null>(null);
  const summary = useMemo(
    () => getWorkoutSummary(workoutContributionData?.days),
    [workoutContributionData?.days],
  );

  useLayoutEffect(() => {
    if (isLoadingDetails || !selectedExerciseId) return;

    const position = pendingScrollPosition.current;
    if (!position) return;

    window.scrollTo({ left: position.x, top: position.y, behavior: "auto" });
    pendingScrollPosition.current = null;
  }, [isLoadingDetails, selectedExerciseId]);

  const handleSelectExercise = (id: number) => {
    pendingScrollPosition.current = { x: window.scrollX, y: window.scrollY };
    onSelectExercise(id);
  };

  if (isLoadingExercises) {
    return (
      <main id="main-content">
        <div className="max-w-2xl mx-auto space-y-8 px-4 pb-8">
          <div className="pt-4">
            <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
          </div>

          <div
            role="status"
            aria-label="Loading analytics"
            className="space-y-6"
          >
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Card
                  key={idx}
                  className="gap-2 p-4"
                >
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-8 w-16" />
                </Card>
              ))}
            </div>
            <Card>
              <CardContent className="space-y-3 py-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-[160px] w-full" />
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    );
  }

  if (exercises.length === 0) {
    return (
      <main id="main-content">
        <div className="max-w-2xl mx-auto space-y-8 px-4 pb-8">
          <div className="pt-4">
            <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
          </div>

          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">
              Add an exercise first to see analytics.
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  const selectedExerciseName =
    exercises.find((exercise) => exercise.id === selectedExerciseId)?.name ??
    "";

  return (
    <main id="main-content">
      <div className="max-w-2xl mx-auto space-y-8 px-4 pb-8">
        <div className="pt-4">
          <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
        </div>

        <AnalyticsSummaryCards summary={summary} />

        {workoutContributionData ? (
          <WorkoutContributionGraph
            data={workoutContributionData}
            defaultOpen
            variant="inline"
          />
        ) : (
          <Card
            role="status"
            aria-label="Loading workout trends"
          >
            <CardContent className="space-y-3 py-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-[160px] w-full" />
            </CardContent>
          </Card>
        )}

        {workoutContributionData ? (
          <WorkoutVolumeChart
            data={workoutContributionData}
            focusValues={workoutFocusValues}
          />
        ) : (
          <Card
            role="status"
            aria-label="Loading workout volume"
          >
            <CardContent className="space-y-4 py-2">
              <Skeleton className="h-6 w-44" />
              <div className="flex justify-center">
                <Skeleton className="h-9 w-56" />
              </div>
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-[280px] w-full" />
            </CardContent>
          </Card>
        )}

        <section className="space-y-4">
          <h2 className="text-2xl font-semibold tracking-tight">
            Exercise Progress
          </h2>

          <div className="flex justify-center">
            <GenericCombobox
              className="max-w-md"
              options={exercises}
              selected={selectedExerciseName}
              ariaLabel="Exercise options"
              inputAriaLabel="Search exercises"
              placeholder="Select an exercise"
              onChange={(exercise) => handleSelectExercise(exercise.id)}
            />
          </div>
        </section>

        {featureFlags.trainingGuidance && userId && selectedExerciseId && (
          <TrainingAssessment
            key={assessmentWeek ?? "default"}
            assessmentWeek={assessmentWeek}
            userId={userId}
            exerciseId={selectedExerciseId}
          />
        )}

        {isLoadingDetails || !selectedExerciseId ? (
          <div
            role="status"
            aria-live="polite"
            aria-label="Loading exercise metrics"
            className="space-y-4"
          >
            <div className="flex justify-center">
              <Skeleton className="h-9 w-56" />
            </div>
            <Card>
              <CardContent className="space-y-3 py-2">
                <Skeleton className="h-6 w-48" />
                <Skeleton className="h-4 w-64" />
                <Skeleton className="h-[280px] w-full" />
              </CardContent>
            </Card>
            <div className="flex items-center justify-between">
              <Skeleton className="h-9 w-24" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-9 w-24" />
            </div>
          </div>
        ) : (
          <ExerciseMetricCharts
            exerciseId={selectedExerciseId}
            exerciseSets={exerciseSets}
            isDemoMode={isDemoMode}
            hideHeading
          />
        )}
      </div>
    </main>
  );
}
