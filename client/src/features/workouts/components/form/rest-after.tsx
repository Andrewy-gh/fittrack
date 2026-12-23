import { formatTime } from "../../utils/timing";

export function RestAfter({ id, seconds }: { id: string; seconds?: number }) {
  const time = seconds == null ? null : formatTime(seconds);
  return (
    <span className="w-20 shrink-0 text-right text-sm tabular-nums">
      <span
        id={id}
        className="sr-only"
      >
        Rest after: {time ?? "Not recorded"}
      </span>
      <span aria-hidden="true">
        {time ?? <span className="text-muted-foreground">—</span>}
      </span>
    </span>
  );
}
