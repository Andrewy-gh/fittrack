import { formatTime } from "../../utils/timing";

export function RestAfter({
  id,
  seconds,
  lastInGroup = false,
}: {
  id: string;
  seconds?: number;
  lastInGroup?: boolean;
}) {
  const time = seconds == null ? null : formatTime(seconds);
  const qualifier = lastInGroup && time != null ? "before next set" : null;
  return (
    <span className="w-20 shrink-0 text-right text-sm tabular-nums">
      <span
        id={id}
        className="sr-only"
      >
        Rest after: {time ?? "Not recorded"} {qualifier}
      </span>
      <span aria-hidden="true">
        <span className={time == null ? "text-muted-foreground" : undefined}>
          {time ?? "—"}
        </span>
        {qualifier && (
          <span className="block text-xs text-muted-foreground">
            {qualifier}
          </span>
        )}
      </span>
    </span>
  );
}
