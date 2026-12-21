import { type ComponentProps, type KeyboardEvent } from "react";
import { CirclePlus } from "lucide-react";
import { CommandItem } from "@/components/ui/command";
import {
  activateTouchTap,
  beginTouchTapTracking,
  cancelTouchTapTracking,
  shouldSuppressTouchClick,
  updateTouchTapTracking,
} from "@/lib/touch-activation";
import { cn } from "@/lib/utils";

type TouchActivationHandlers = Pick<
  ComponentProps<typeof CommandItem>,
  | "onClickCapture"
  | "onTouchCancel"
  | "onTouchEnd"
  | "onTouchMove"
  | "onTouchStart"
>;

export function CommandAddItem({
  query,
  onCreate,
  touchEnabled = false,
}: {
  query: string;
  onCreate: () => void;
  touchEnabled?: boolean;
}) {
  const touchActivationHandlers: TouchActivationHandlers = touchEnabled
    ? {
        onClickCapture: (event) => {
          if (!shouldSuppressTouchClick(event.currentTarget, event.timeStamp)) {
            return;
          }

          event.preventDefault();
          event.stopPropagation();
        },
        onTouchStart: (event) => {
          beginTouchTapTracking(event.currentTarget, event);
        },
        onTouchMove: (event) => {
          updateTouchTapTracking(event.currentTarget, event);
        },
        onTouchCancel: (event) => {
          cancelTouchTapTracking(event.currentTarget);
        },
        onTouchEnd: (event) => {
          activateTouchTap(event.currentTarget, event);
        },
      }
    : {};

  return (
    <CommandItem
      value={`Create "${query}"`}
      tabIndex={0}
      aria-label={`Create "${query}"`}
      onSelect={onCreate}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        onCreate();
      }}
      {...touchActivationHandlers}
      className={cn(
        "cursor-pointer focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
        touchEnabled && "touch-manipulation",
      )}
    >
      <CirclePlus className="mr-2 h-4 w-4" />
      Create "{query}"
    </CommandItem>
  );
}
