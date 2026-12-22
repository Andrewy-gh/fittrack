import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type DbExercise,
  useCreateExerciseMutation,
} from "@/features/exercises/api/exercises";
import { getErrorMessage } from "@/lib/errors";
import { validateWorkoutText } from "@/lib/workout-text";

type ExerciseCreateDialogProps = {
  exercises: DbExercise[];
  initialName: string;
  onClose: () => void;
  userId?: string;
};

/** Creates an exercise and opens it. Mount only while the dialog is open. */
export function ExerciseCreateDialog({
  exercises,
  initialName,
  onClose,
  userId,
}: ExerciseCreateDialogProps) {
  const navigate = useNavigate();
  const createExercise = useCreateExerciseMutation(userId);
  const [name, setName] = useState(initialName);
  const [submitError, setSubmitError] = useState<string>();
  const trimmedName = name.trim();
  const error =
    validateWorkoutText(trimmedName, "Exercise name") ?? submitError;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createExercise.isPending) return;
    if (!trimmedName) {
      setSubmitError("Exercise name is required");
      return;
    }
    // The API returns the existing exercise instead of rejecting a duplicate.
    const duplicate = exercises.find(
      (exercise) =>
        exercise.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (duplicate) {
      setSubmitError(`You already have an exercise named '${duplicate.name}'`);
      return;
    }

    try {
      const { id } = await createExercise.mutateAsync({
        body: { name: trimmedName },
      });
      toast.success("Exercise added");
      await navigate({
        to: "/exercises/$exerciseId",
        params: { exerciseId: id },
      });
    } catch (cause) {
      setSubmitError(
        getErrorMessage(cause, "Failed to add exercise. Please try again."),
      );
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !createExercise.isPending) onClose();
      }}
    >
      <DialogContent>
        <form
          onSubmit={handleSubmit}
          noValidate
        >
          <DialogHeader>
            <DialogTitle>Add Exercise</DialogTitle>
            <DialogDescription>
              Name the exercise. You can log sets for it in any workout.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-4">
            <Label htmlFor="new-exercise-name">Exercise name</Label>
            <Input
              id="new-exercise-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setSubmitError(undefined);
              }}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "new-exercise-name-error" : undefined}
              required
              disabled={createExercise.isPending}
              autoFocus
            />
            {error && (
              <p
                id="new-exercise-name-error"
                role="alert"
                className="text-sm text-destructive"
              >
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={createExercise.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={createExercise.isPending}
            >
              {createExercise.isPending ? "Adding..." : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
