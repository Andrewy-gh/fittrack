import { useState } from "react";
import { onlineManager, useMutation } from "@tanstack/react-query";
import type {
  WorkoutRenameFocusRequest,
  WorkoutWorkoutResponse,
} from "@/client";
import { postWorkoutsFocusValuesRenameMutation } from "@/client/@tanstack/react-query.gen";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { validateWorkoutText } from "@/lib/workout-text";
import { invalidateTrainingData } from "../api/training-data-cache";

// Do not carry keyboard activation from Review changes into Confirm.
function focusPreview(element: HTMLParagraphElement | null) {
  element?.focus();
}

export function RenameWorkoutFocus({
  userId,
  workouts,
  names,
  activeFocus,
  onChanged,
}: {
  userId: string;
  workouts: WorkoutWorkoutResponse[];
  names: string[];
  activeFocus: string;
  onChanged: (change: WorkoutRenameFocusRequest) => void;
}) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [input, setInput] = useState("");
  const [savedTarget, setSavedTarget] = useState("");
  const [preview, setPreview] = useState<WorkoutRenameFocusRequest>();
  const [offline, setOffline] = useState(false);
  // Saved names can include whitespace. Only normalize a newly typed name.
  const destination = savedTarget || input.trim();
  const error = validateWorkoutText(destination, "Workout focus");
  const expectedCount = source
    ? workouts.filter((w) => w.workout_focus === source).length
    : 0;
  const mutation = useMutation({
    ...postWorkoutsFocusValuesRenameMutation({
      headers: { "x-fittrack-expected-user": userId },
    }),
    // Never let the mutation cache replay a history change on reconnect.
    networkMode: "always",
    retry: false,
    onSettled: () => invalidateTrainingData(userId),
  });
  const merging = names.includes(destination);

  function changeOpen(next: boolean) {
    if (mutation.isPending) return;
    if (next) {
      setSource(activeFocus);
      setInput("");
      setSavedTarget("");
      setPreview(undefined);
      setOffline(false);
      mutation.reset();
    }
    setOpen(next);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={changeOpen}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
        >
          Rename focus
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!mutation.isPending}
        className="max-h-[90dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {preview
              ? merging
                ? "Merge focuses?"
                : "Rename focus?"
              : "Rename or merge a focus"}
          </DialogTitle>
          <DialogDescription>
            {preview
              ? "This changes your workout history and analytics. No workouts will be deleted."
              : "Choose a saved focus, then enter a new name or select an existing one to merge."}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <p
            tabIndex={-1}
            ref={focusPreview}
            className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            Change “{preview.source}” to “{preview.destination}” on{" "}
            <strong>
              {preview.expectedCount} saved{" "}
              {preview.expectedCount === 1 ? "workout" : "workouts"}
            </strong>
            ?
          </p>
        ) : (
          <>
            <Label htmlFor="saved-focus">Saved focus</Label>
            <select
              className="h-10 w-full min-w-0 rounded-md border bg-background px-3"
              id="saved-focus"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setSavedTarget("");
              }}
            >
              <option value="">Choose a focus</option>
              {names.map((name) => (
                <option
                  key={name}
                  value={name}
                >
                  {JSON.stringify(name)}
                </option>
              ))}
            </select>
            <Label htmlFor="merge-focus">Rename or merge into</Label>
            <select
              className="h-10 w-full min-w-0 rounded-md border bg-background px-3"
              id="merge-focus"
              value={savedTarget}
              onChange={(e) => setSavedTarget(e.target.value)}
            >
              <option value="">Use a new name</option>
              {names
                .filter((name) => name !== source)
                .map((name) => (
                  <option
                    key={name}
                    value={name}
                  >
                    {JSON.stringify(name)}
                  </option>
                ))}
            </select>
            {!savedTarget && (
              <>
                <Label htmlFor="new-focus">New name</Label>
                <Input
                  id="new-focus"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {mutation.isError && (
              <p role="alert">
                Could not confirm the change. Check your saved workouts and
                review the count again.
              </p>
            )}
          </>
        )}
        {offline && (
          <p role="alert">
            You’re offline. Reconnect and confirm again, or cancel.
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => changeOpen(false)}
          >
            Cancel
          </Button>
          {preview ? (
            <Button
              key="confirm"
              disabled={mutation.isPending}
              onClick={() => {
                if (!onlineManager.isOnline()) {
                  setOffline(true);
                  return;
                }
                setOffline(false);
                mutation.mutate(
                  { body: preview },
                  {
                    onSuccess: () => {
                      setOpen(false);
                      onChanged(preview);
                    },
                    onError: () => setPreview(undefined),
                  },
                );
              }}
            >
              {mutation.isPending
                ? "Updating…"
                : merging
                  ? "Confirm merge"
                  : "Confirm rename"}
            </Button>
          ) : (
            <Button
              disabled={
                !source.trim() ||
                !expectedCount ||
                !destination.trim() ||
                (!!savedTarget && !names.includes(savedTarget)) ||
                source === destination ||
                !!error
              }
              onClick={() => setPreview({ source, destination, expectedCount })}
            >
              Review changes
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
