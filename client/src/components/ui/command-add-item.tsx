import { type ButtonHTMLAttributes } from "react";
import { CirclePlus } from "lucide-react";
import {
  activateTouchTap,
  beginTouchTapTracking,
  cancelTouchTapTracking,
  shouldSuppressTouchClick,
  updateTouchTapTracking,
} from "@/lib/touch-activation";

type TouchActivationHandlers = Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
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
    <button
      type="button"
      role="option"
      aria-label={`Create "${query}"`}
      onClick={onCreate}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        onCreate();
      }}
      {...touchActivationHandlers}
      className={`flex w-full cursor-pointer items-center rounded-sm px-2 py-1.5 text-left hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring${touchEnabled ? " touch-manipulation" : ""}`}
    >
      <CirclePlus className="mr-2 h-4 w-4" />
      Create "{query}"
    </button>
  );
}
