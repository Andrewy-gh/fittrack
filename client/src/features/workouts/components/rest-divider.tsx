import { ArrowDown, Clock3 } from "lucide-react";
import { formatTime } from "../utils/timing";

export function RestDivider({
  seconds,
  lastInGroup = false,
}: {
  seconds?: number;
  lastInGroup?: boolean;
}) {
  if (seconds == null) return null;
  const Icon = lastInGroup ? ArrowDown : Clock3;
  return (
    <p className="flex items-center justify-center gap-1.5 py-2 text-xs text-muted-foreground tabular-nums before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      <Icon
        aria-hidden="true"
        className="size-3.5"
      />
      {formatTime(seconds)} {lastInGroup ? "rest before next set" : "rest"}
    </p>
  );
}
