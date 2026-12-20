import type { SettimingTiming } from "@/client";
import { formatWeight } from "@/lib/utils";
import { formatTime, measurementLabel } from "../utils/timing";

type HistorySet = {
  set_id: number;
  set_order?: number;
  set_type: string;
  reps: number;
  weight?: number | null;
  volume?: number;
  timing?: SettimingTiming;
};

function DurationCell({
  seconds,
  label,
}: {
  seconds?: number;
  label: "work" | "rest" | "rest before next set";
}) {
  const time = seconds == null ? null : formatTime(seconds);
  return (
    <td
      role="cell"
      aria-label={time === null ? "Not recorded" : `${time} ${label}`}
      className={
        time === null || label === "work"
          ? "text-muted-foreground"
          : "font-medium"
      }
    >
      <span className="whitespace-nowrap">{time ?? "—"}</span>
      <span
        aria-hidden="true"
        className="hidden @max-[16rem]:inline text-xs"
      >
        {" "}
        {label === "rest before next set" && time !== null
          ? label
          : label === "work"
            ? "work"
            : "rest after"}
      </span>
    </td>
  );
}

function LiftWeight({ weight }: { weight?: number | null }) {
  return weight == null ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span>{formatWeight(weight)} lb</span>
  );
}

export function SetHistory({
  sets,
  label,
}: {
  sets: HistorySet[];
  label: string;
}) {
  const timed = sets.some((set) => set.timing);
  const hasActivities = sets.some(
    ({ timing }) => timing && timing.kind !== "lift",
  );
  return (
    <div className="@container">
      {/* Keep table navigation in WebKit when rows stack with flex. */}
      <table
        role="table"
        aria-label={label}
        className="w-full text-right text-sm tabular-nums @max-[16rem]:block @max-[16rem]:text-left"
      >
        <thead
          role="rowgroup"
          className="text-xs text-muted-foreground [&_th]:font-medium [&_th]:pb-1.5 @max-[16rem]:sr-only"
        >
          <tr role="row">
            <th
              role="columnheader"
              scope="col"
              className="text-left"
            >
              Set
            </th>
            {hasActivities ? (
              <th
                role="columnheader"
                scope="col"
                className="text-left pl-2"
              >
                Details
              </th>
            ) : (
              <>
                <th
                  role="columnheader"
                  scope="col"
                >
                  Weight
                </th>
                <th
                  role="columnheader"
                  scope="col"
                >
                  Reps
                </th>
              </>
            )}
            {timed ? (
              <>
                <th
                  role="columnheader"
                  scope="col"
                  className="pl-2"
                >
                  Work
                </th>
                <th
                  role="columnheader"
                  scope="col"
                  className="pl-2 whitespace-nowrap"
                >
                  Rest after
                </th>
              </>
            ) : (
              <th
                role="columnheader"
                scope="col"
              >
                Volume
              </th>
            )}
          </tr>
        </thead>
        <tbody
          role="rowgroup"
          className="@max-[16rem]:block @[16rem]:[&_td]:py-2 @[16rem]:[&_td]:pl-2"
        >
          {sets.map((set, index) => {
            const { timing, weight, reps } = set;
            const volume = set.volume ?? (weight ?? 0) * reps;
            const activity = timing && timing.kind !== "lift";
            return (
              <tr
                role="row"
                key={set.set_id}
                className="border-t border-border/70 @max-[16rem]:flex @max-[16rem]:flex-wrap @max-[16rem]:items-baseline @max-[16rem]:gap-x-3 @max-[16rem]:py-2"
              >
                <th
                  role="rowheader"
                  scope="row"
                  className="text-left font-normal text-muted-foreground @max-[16rem]:w-full"
                >
                  <span
                    aria-hidden="true"
                    className="hidden @max-[16rem]:inline"
                  >
                    Set{" "}
                  </span>
                  {set.set_order || index + 1}
                </th>
                <td
                  role="cell"
                  className={
                    hasActivities
                      ? "text-left font-medium text-balance wrap-anywhere"
                      : "font-semibold"
                  }
                >
                  {activity ? (
                    measurementLabel(timing)
                  ) : (
                    <>
                      <LiftWeight weight={weight} />
                      {hasActivities && (
                        <>
                          {" "}
                          × {reps} {reps === 1 ? "rep" : "reps"}
                        </>
                      )}
                    </>
                  )}
                  {set.set_type === "warmup" && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      Warmup
                    </span>
                  )}
                  {timed && !timing && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {formatWeight(volume)} vol
                    </span>
                  )}
                </td>
                {!hasActivities && (
                  <td
                    role="cell"
                    className="font-semibold"
                  >
                    {reps}
                    <span
                      aria-hidden="true"
                      className="hidden @max-[16rem]:inline"
                    >
                      {" "}
                      {reps === 1 ? "rep" : "reps"}
                    </span>
                  </td>
                )}
                {timed ? (
                  <>
                    <DurationCell
                      seconds={timing?.seconds}
                      label="work"
                    />
                    <DurationCell
                      seconds={timing?.restSeconds}
                      label={
                        index === sets.length - 1
                          ? "rest before next set"
                          : "rest"
                      }
                    />
                  </>
                ) : (
                  <td
                    role="cell"
                    className="text-muted-foreground"
                  >
                    {formatWeight(volume)} vol
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {sets.at(-1)?.timing?.restSeconds != null && (
        <p
          aria-hidden="true"
          className="-mt-2 text-right text-xs text-muted-foreground @max-[16rem]:hidden"
        >
          before next set
        </p>
      )}
    </div>
  );
}

export function SetTotals({
  sets,
}: {
  sets: { reps: number; volume: number }[];
}) {
  const reps = sets.reduce((sum, set) => sum + set.reps, 0);
  if (!reps) return null;
  const volume = sets.reduce((sum, set) => sum + set.volume, 0);
  return (
    <p className="mb-3 text-sm tabular-nums text-muted-foreground">
      {reps} {reps === 1 ? "rep" : "reps"} · {volume.toLocaleString()} vol
    </p>
  );
}
