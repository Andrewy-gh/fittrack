import { Link } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";
import { useDisplayMode } from "@/hooks/use-display-mode";
import type { useWorkoutDraftStatus } from "@/lib/local-storage";

export function WorkoutResumeBar({
  sessions,
}: {
  sessions: ReturnType<typeof useWorkoutDraftStatus>["sessions"];
}) {
  const display = useDisplayMode();
  const first = sessions[0];
  if (!first) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-40 px-4"
      style={{
        bottom:
          display === "pwa"
            ? "calc(5.25rem + env(safe-area-inset-bottom))"
            : "calc(1rem + env(safe-area-inset-bottom))",
      }}
    >
      <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-2 rounded-2xl border border-primary/40 bg-card px-3 shadow-lg">
        <Link
          to="/workouts/new"
          search={first.search}
          aria-label={first.label + " · " + first.title}
          className="flex min-w-0 flex-1 items-center gap-2 py-3"
        >
          <Clock className="size-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{first.title}</p>
            <p className="text-xs text-muted-foreground">In progress</p>
          </div>
          <span className="text-sm font-semibold text-primary">Resume</span>
        </Link>
        {sessions.length > 1 && (
          <Dialog>
            <DialogTrigger asChild>
              <Button
                variant="outline"
                size="sm"
              >
                {sessions.length} open
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Workouts in progress</DialogTitle>
                <DialogDescription>
                  Choose a workout on this device.
                </DialogDescription>
              </DialogHeader>
              {sessions.map((item) => (
                <DialogClose
                  asChild
                  key={item.label}
                >
                  <Link
                    to="/workouts/new"
                    search={item.search}
                    className="rounded-xl border p-3 hover:bg-accent"
                  >
                    <span className="block break-words font-semibold">
                      {item.title}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {item.label}
                    </span>
                  </Link>
                </DialogClose>
              ))}
            </DialogContent>
          </Dialog>
        )}
      </div>
    </div>
  );
}
