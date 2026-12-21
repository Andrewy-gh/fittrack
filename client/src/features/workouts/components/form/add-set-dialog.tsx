import { Suspense } from "react";
import { withForm } from "@/hooks/form";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MOCK_VALUES } from "./form-options";
import {
  ErrorBoundary,
  InlineErrorFallback,
} from "@/components/error-boundary";
import {
  shouldDiscardSetOnDismiss,
  validateSetReps,
} from "./workout-form-helpers";

type AddSetDialogProps = {
  kind: "new" | "existing";
  exerciseIndex: number;
  setIndex: number;
  onSaveSet: () => void;
  onClose: () => void;
  onDiscardInvalidSet: () => void;
  onRemoveSet: () => void;
};

export const AddSetDialog = withForm({
  defaultValues: MOCK_VALUES,
  // SAFETY: TanStack withForm spreads this empty defaults object before the props
  // supplied by every AddSetDialog caller, so it is only a type witness for the generic.
  props: {} as AddSetDialogProps,
  render: function Render({
    form,
    kind,
    exerciseIndex,
    setIndex,
    onSaveSet,
    onClose,
    onDiscardInvalidSet,
    onRemoveSet,
  }) {
    const shouldDiscardSet = (values: typeof form.state.values) => {
      const set = values.exercises?.[exerciseIndex]?.sets?.[setIndex];
      return shouldDiscardSetOnDismiss(set);
    };

    const handleDismiss = () => {
      if (shouldDiscardSet(form.state.values)) {
        onDiscardInvalidSet();
        return;
      }
      onClose();
    };

    return (
      <Dialog
        open={true}
        onOpenChange={(open) => {
          if (!open) {
            handleDismiss();
          }
        }}
      >
        <DialogContent className="w-[90vw] max-w-md sm:max-w-lg mx-auto">
          <DialogHeader className="mb-4">
            <DialogTitle className="text-xl font-semibold">
              {kind === "existing" ? "Edit Set" : "Add Set"}
            </DialogTitle>
            <DialogDescription>
              Enter the load, reps, and set type for this exercise set.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (
                form.state.canSubmit &&
                form.state.isValid &&
                !shouldDiscardSet(form.state.values)
              ) {
                onSaveSet();
              }
            }}
          >
            <form.AppField
              name={`exercises[${exerciseIndex}].sets[${setIndex}].weight`}
              children={(field) => (
                <field.InputField
                  label="Weight"
                  type="number"
                  step="0.1"
                  min="0"
                  className="sm:text-center sm:h-9"
                />
              )}
            />
            <form.AppField
              name={`exercises[${exerciseIndex}].sets[${setIndex}].reps`}
              validators={{
                onChange: ({ value }) => validateSetReps(value),
                onSubmit: ({ value }) => validateSetReps(value),
              }}
              children={(field) => {
                return (
                  <field.InputField
                    label="Reps"
                    type="number"
                    className="sm:text-center sm:h-9"
                  />
                );
              }}
            />
            <ErrorBoundary
              fallback={
                <InlineErrorFallback message="Failed to load set type selector" />
              }
            >
              <Suspense
                fallback={
                  <div className="space-y-4">
                    <Label>Set Type</Label>
                    <Skeleton className="h-9 w-full" />
                  </div>
                }
              >
                <form.AppField
                  name={`exercises[${exerciseIndex}].sets[${setIndex}].setType`}
                  children={(field) => <field.SetTypeSelect />}
                />
              </Suspense>
            </ErrorBoundary>
            <form.Subscribe
              selector={(state) =>
                !state.canSubmit ||
                !state.isValid ||
                shouldDiscardSet(state.values)
              }
              children={(isDisabled) => {
                return (
                  <Button
                    type="submit"
                    className="w-full mt-6 text-base font-semibold rounded-lg"
                    disabled={isDisabled}
                  >
                    Save Set
                  </Button>
                );
              }}
            />
            <form.Subscribe
              selector={(state) => shouldDiscardSet(state.values)}
              children={(shouldDiscard) => (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full mt-6 text-base font-semibold rounded-lg"
                  onClick={shouldDiscard ? onDiscardInvalidSet : onRemoveSet}
                >
                  {shouldDiscard ? "Cancel" : "Remove Set"}
                </Button>
              )}
            />
          </form>
        </DialogContent>
      </Dialog>
    );
  },
});
