import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import type {
  ExerciseExerciseMetricsHistoryPoint,
  ExerciseExerciseWithSetsResponse,
} from "@/client";
import { exerciseMetricsHistoryQueryOptions } from "@/features/exercises/api/exercises";
import { computeDemoMetricsHistory } from "@/features/exercises/utils/metrics-history";
import {
  buildSessionMetricChartData,
  getSessionMetricBucket,
  type SessionMetricAggregation,
} from "@/features/exercises/utils/session-metric-buckets";
import { RangeSelector } from "@/components/charts/chart-bar-vol.components";
import type { RangeType } from "@/components/charts/chart-bar-vol.utils";
import type { MetricPoint } from "@/components/charts/chart-bar-metric";
import { LazyMetricChart } from "@/components/charts/lazy-metric-chart";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

function hasWeightedMetrics(
  points: ExerciseExerciseMetricsHistoryPoint[],
): boolean {
  return points.some(
    (point) =>
      (point.session_best_e1rm ?? 0) > 0 ||
      (point.session_avg_e1rm ?? 0) > 0 ||
      (point.session_avg_intensity ?? 0) > 0 ||
      (point.session_best_intensity ?? 0) > 0 ||
      (point.total_volume_working ?? 0) > 0,
  );
}

export function ExerciseMetricCharts({
  exerciseId,
  exerciseSets,
  isDemoMode,
  hideHeading = false,
}: {
  exerciseId: number;
  exerciseSets: ExerciseExerciseWithSetsResponse[];
  isDemoMode: boolean;
  hideHeading?: boolean;
}) {
  const router = useRouter();
  const [selectedRange, setSelectedRange] = useState<RangeType>("M");

  const onWorkoutClick = (workoutId: number) =>
    router.navigate({ to: "/workouts/$workoutId", params: { workoutId } });

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        {!hideHeading && (
          <h2 className="text-xl font-semibold tracking-tight">Progress</h2>
        )}

        <div className="flex justify-center">
          <RangeSelector
            selectedRange={selectedRange}
            onRangeChange={setSelectedRange}
          />
        </div>
      </div>

      {isDemoMode ? (
        <DemoCharts
          exerciseSets={exerciseSets}
          range={selectedRange}
          onWorkoutClick={onWorkoutClick}
        />
      ) : (
        <AuthedCharts
          exerciseId={exerciseId}
          range={selectedRange}
          onWorkoutClick={onWorkoutClick}
        />
      )}
    </section>
  );
}

const CHART_CONFIGS: ReadonlyArray<{
  title: string;
  description: string;
  unit: "lb" | "%" | "vol";
  aggregation: SessionMetricAggregation;
  pick: (point: ExerciseExerciseMetricsHistoryPoint) => number;
}> = [
  {
    title: "Best Strength Estimate",
    description: "What you could lift once, in pounds.",
    unit: "lb",
    aggregation: "maximum",
    pick: (p) => p.session_best_e1rm ?? 0,
  },
  {
    title: "Average Strength Estimate",
    description: "Your average across workouts, in pounds.",
    unit: "lb",
    aggregation: "average",
    pick: (p) => p.session_avg_e1rm ?? 0,
  },
  {
    title: "Average Weight vs. Max",
    description: "Your workout average, as a percentage of your max.",
    unit: "%",
    aggregation: "average",
    pick: (p) => p.session_avg_intensity ?? 0,
  },
  {
    title: "Highest Percentage of Max",
    description: "The highest percentage reached in one working set.",
    unit: "%",
    aggregation: "maximum",
    pick: (p) => p.session_best_intensity ?? 0,
  },
  {
    title: "Total Weight Moved",
    description: "Weight × reps across your working sets.",
    unit: "vol",
    aggregation: "sum",
    pick: (p) => p.total_volume_working ?? 0,
  },
];

function MetricChartsBody({
  points,
  range,
  onWorkoutClick,
  statusMessage,
}: {
  points: ExerciseExerciseMetricsHistoryPoint[];
  range: RangeType;
  onWorkoutClick: (workoutId: number) => void;
  statusMessage?: string;
}) {
  const [activeChartIndex, setActiveChartIndex] = useState(0);
  const safeIndex = Math.min(activeChartIndex, CHART_CONFIGS.length - 1);
  const activeConfig = CHART_CONFIGS[safeIndex];

  const activeData: MetricPoint[] = useMemo(
    () =>
      buildSessionMetricChartData(
        points,
        range,
        activeConfig.pick,
        activeConfig.aggregation,
      ),
    [points, range, activeConfig],
  );

  if (points.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        No working sets yet for this exercise.
      </p>
    );
  }

  if (!hasWeightedMetrics(points)) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        Add weight to your working sets to see these charts.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {statusMessage ? (
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-muted-foreground"
        >
          {statusMessage}
        </p>
      ) : null}

      <LazyMetricChart
        title={activeConfig.title}
        description={activeConfig.description}
        range={range}
        bucket={getSessionMetricBucket(range)}
        data={activeData}
        unit={activeConfig.unit}
        onWorkoutClick={onWorkoutClick}
      />

      <div className="flex items-center justify-center gap-4 pb-1">
        <button
          type="button"
          aria-label="Previous graph"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          onClick={() => setActiveChartIndex((prev) => Math.max(0, prev - 1))}
          disabled={safeIndex === 0}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <p className="min-w-24 text-center text-xs text-muted-foreground tabular-nums">
          Graph {safeIndex + 1} of {CHART_CONFIGS.length}
        </p>

        <button
          type="button"
          aria-label="Next graph"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          onClick={() =>
            setActiveChartIndex((prev) =>
              Math.min(CHART_CONFIGS.length - 1, prev + 1),
            )
          }
          disabled={safeIndex === CHART_CONFIGS.length - 1}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

function AuthedCharts({
  exerciseId,
  range,
  onWorkoutClick,
}: {
  exerciseId: number;
  range: RangeType;
  onWorkoutClick: (workoutId: number) => void;
}) {
  const { data, error, isFetching, isPending } = useQuery(
    exerciseMetricsHistoryQueryOptions(exerciseId),
  );

  if (error && !data) {
    throw error;
  }
  if (isPending && !data) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label="Loading your progress"
        className="space-y-4"
      >
        <div className="min-h-5" />
        <Card>
          <CardContent className="space-y-3 py-2">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-64" />
            <Skeleton className="h-[280px] w-full" />
          </CardContent>
        </Card>
        <div className="flex items-center justify-center gap-4 pb-1">
          <Skeleton className="h-9 w-9 rounded-full" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-9 rounded-full" />
        </div>
      </div>
    );
  }

  const points = data?.points ?? [];
  const statusMessage =
    error && data
      ? "Couldn't update chart. Showing previous data."
      : isFetching
        ? "Updating chart..."
        : undefined;
  return (
    <MetricChartsBody
      points={points}
      range={range}
      onWorkoutClick={onWorkoutClick}
      statusMessage={statusMessage}
    />
  );
}

function DemoCharts({
  exerciseSets,
  range,
  onWorkoutClick,
}: {
  exerciseSets: ExerciseExerciseWithSetsResponse[];
  range: RangeType;
  onWorkoutClick: (workoutId: number) => void;
}) {
  const demo = useMemo(
    () => computeDemoMetricsHistory(exerciseSets),
    [exerciseSets],
  );
  const points = demo.points;
  return (
    <MetricChartsBody
      points={points}
      range={range}
      onWorkoutClick={onWorkoutClick}
    />
  );
}
