import type { SettimingTiming } from "@/client";
import { formatWeight } from "@/lib/utils";
import { timingLabel } from "../utils/timing";

type HistorySet = {
  set_order?: number;
  reps: number;
  weight?: number | null;
  volume?: number;
  timing?: SettimingTiming;
};

export function SetHistoryRow({
  set,
  index,
}: {
  set: HistorySet;
  index: number;
}) {
  const { timing, weight, reps } = set;
  const volume = set.volume ?? (weight ?? 0) * reps;
  return (
    <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
      <span className="w-6 shrink-0 font-medium text-muted-foreground">
        {set.set_order ?? index + 1}
      </span>
      {timing && timing.kind !== "lift" ? (
        <span className="tabular-nums">{timingLabel(timing)}</span>
      ) : (
        <div className="flex flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex items-center gap-2 font-medium">
            <span>{formatWeight(weight ?? 0)} lbs</span>
            <span>×</span>
            <span>{reps} reps</span>
          </div>
          <span className="text-muted-foreground tabular-nums">
            {timing ? timingLabel(timing) : formatWeight(volume) + " vol"}
          </span>
        </div>
      )}
    </div>
  );
}
