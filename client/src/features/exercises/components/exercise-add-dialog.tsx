import { onlineManager } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCreateExerciseMutation } from "@/features/exercises/api/exercises";
import type { OwnExercise } from "@/features/exercises/utils/exercise-search";
import { getErrorMessage } from "@/lib/errors";
import { type ExerciseChoice, ExercisePicker } from "./exercise-picker";

type ExerciseAddDialogProps = {
  exercises: readonly OwnExercise[];
  initialSearch: string;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  userId?: string;
};

/** Adds an exercise and opens it. Mount only while the dialog is open. */
export function ExerciseAddDialog({
  exercises,
  initialSearch,
  onClose,
  triggerRef,
  userId,
}: ExerciseAddDialogProps) {
  const navigate = useNavigate();
  const createExercise = useCreateExerciseMutation(userId);
  const [error, setError] = useState<string>();
  // The saved exercise joins the list before its page opens, which would remove
  // the chosen row and its focus. Show the list as it was until then.
  const [listWhileAdding, setListWhileAdding] = useState<typeof exercises>();
  const isAdding = listWhileAdding !== undefined;
  const isMounted = useRef(false);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  async function open(exerciseId: number, suggestedMatch?: string) {
    await navigate({
      to: "/exercises/$exerciseId",
      params: { exerciseId },
      search: { suggestedMatch },
    });
  }

  async function add(body: { name: string; catalog_id?: string }) {
    if (userId && !onlineManager.isOnline()) {
      setError("You’re offline. Reconnect and try again.");
      return;
    }
    setError(undefined);
    setListWhileAdding(exercises);
    try {
      const { id } = await createExercise.mutateAsync({ body });
      toast.success("Exercise added");
      // The user may have left with the browser's Back button.
      if (isMounted.current) await open(id);
    } catch (cause) {
      setListWhileAdding(undefined);
      setError(
        getErrorMessage(cause, "Failed to add exercise. Please try again."),
      );
    }
  }

  function choose(choice: ExerciseChoice<OwnExercise>) {
    switch (choice.type) {
      case "own":
        return void open(choice.exercise.id);
      case "same-name":
        return void open(choice.exercise.id, choice.entry.id);
      case "catalog":
        return void add({
          name: choice.entry.name,
          catalog_id: choice.entry.id,
        });
      case "new":
        return void add({ name: choice.name });
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen && !createExercise.isPending) onClose();
      }}
    >
      <DialogContent
        // A fixed height keeps the search still while the results change.
        className="group flex flex-col gap-3 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:px-4 max-sm:pt-[max(1.5rem,env(safe-area-inset-top))] max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:[--dialog-viewport-gutter:0px] max-sm:data-[dialog-viewport-active=true]:py-3 sm:h-[85dvh]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Add Exercise</DialogTitle>
          <DialogDescription className="group-data-[dialog-viewport-active=true]:sr-only">
            {userId
              ? "Pick one from the catalog or create your own."
              : "Name the exercise. You can log sets for it in any workout."}
          </DialogDescription>
        </DialogHeader>
        <ExercisePicker
          exercises={listWhileAdding ?? exercises}
          isDemoMode={!userId}
          initialSearch={initialSearch}
          ownAction="Open"
          isBusy={isAdding}
          onChoose={choose}
        />
        {(isAdding || error) && (
          // Stays in view, because the chosen row can be far down the list.
          <p
            role={error ? "alert" : "status"}
            className={`shrink-0 rounded-md border bg-background p-3 text-sm shadow-sm ${error ? "text-destructive" : ""}`}
          >
            {error ?? "Adding…"}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
