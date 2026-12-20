import { formatTime } from "../utils/timing";
import {
  Dumbbell,
  Hash,
  RotateCcw,
  Weight,
  Timer,
  Hourglass,
} from "lucide-react";
import { StatsGrid, weightFormatter } from "@/components/stats-grid";

export interface WorkoutDetailSummaryCardsProps {
  uniqueExercises: number;
  totalSets: number;
  totalReps: number;
  totalVolume: number;
  workSeconds?: number;
  restSeconds?: number;
}

export function WorkoutDetailSummaryCards({
  uniqueExercises,
  totalSets,
  totalReps,
  totalVolume,
  workSeconds = 0,
  restSeconds,
}: WorkoutDetailSummaryCardsProps) {
  const timedOnly = workSeconds > 0 && totalReps === 0;
  const loggedRest = restSeconds == null ? "—" : formatTime(restSeconds);
  return (
    <>
      <StatsGrid
        items={[
          {
            label: "Exercises",
            value: uniqueExercises,
            icon: Dumbbell,
          },
          {
            label: "Total Sets",
            value: totalSets,
            icon: Hash,
          },
          timedOnly
            ? {
                label: "Work time",
                value: formatTime(workSeconds),
                icon: Timer,
              }
            : {
                label: "Total Reps",
                value: totalReps,
                icon: RotateCcw,
              },
          timedOnly
            ? {
                label: "Logged rest",
                value: loggedRest,
                icon: Hourglass,
              }
            : {
                label: "Volume",
                value: totalVolume,
                icon: Weight,
                valueFormatter: weightFormatter,
              },
        ]}
      />
      {workSeconds > 0 && !timedOnly && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">Work time</dt>
            <dd>{formatTime(workSeconds)}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">Logged rest</dt>
            <dd>{loggedRest}</dd>
          </div>
        </dl>
      )}
    </>
  );
}
