import { validateWorkoutText } from "@/lib/workout-text";
import { useId, useRef, useState } from "react";
import { useFieldContext } from "@/hooks/form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { GenericCombobox } from "@/components/generic-combobox";
import { Target, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { WorkoutFocus } from "@/features/workouts/api/workouts";

export default function WorkoutFocusCombobox({
  workoutsFocus,
}: {
  workoutsFocus: WorkoutFocus[]; // Input: workout focus values from the database
}) {
  const field = useFieldContext<string>();
  const [open, setOpen] = useState(false);
  const [selectedWorkoutFocus, setSelectedWorkoutFocus] =
    useState<WorkoutFocus>();

  const [localOptions, setLocalOptions] = useState<WorkoutFocus[]>([]);
  const workingWorkoutsFocus = [
    ...workoutsFocus,
    ...localOptions.filter(
      (option) => !workoutsFocus.some((saved) => saved.name === option.name),
    ),
  ];

  function handleSelect(option: WorkoutFocus) {
    setSelectedWorkoutFocus(option);
  }

  function handleAppendGroup(name: string) {
    // For new workout focus values, just add them to the working list
    const newWorkoutFocus = { name };
    setLocalOptions((prev) => [...prev, newWorkoutFocus]);
    handleSelect(newWorkoutFocus);
  }

  function handleAddWorkoutFocus() {
    field.setValue(selectedWorkoutFocus?.name ?? "");
    setOpen(false);
    setSelectedWorkoutFocus(undefined);
  }

  function handleReset() {
    field.setValue("");
    setSelectedWorkoutFocus(undefined);
  }

  const valueId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
    >
      <Card className="relative p-0 h-full min-h-32">
        <DialogTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-label="Workout Focus"
            aria-describedby={valueId}
            className="flex h-full w-full cursor-pointer flex-col justify-between rounded-xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <div
              className={cn(
                "mb-2 flex items-center gap-2",
                field.state.value && "pr-6",
              )}
            >
              <Target
                className="w-5 h-5 text-primary"
                aria-hidden="true"
              />
              <span className="font-semibold text-sm tracking-tight">
                Workout Focus
              </span>
            </div>
            <div
              id={valueId}
              className={cn(
                "text-xs font-semibold [overflow-wrap:anywhere]",
                field.state.value
                  ? "text-card-foreground"
                  : "font-normal text-muted-foreground",
              )}
            >
              {field.state.value || "What is your focus for today?"}
            </div>
          </button>
        </DialogTrigger>
        {field.state.value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Clear workout focus"
            className="absolute right-3 top-3 h-6 w-6 text-muted-foreground hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation();
              handleReset();
              triggerRef.current?.focus();
            }}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </Card>
      <DialogContent className="w-[90vw] max-w-md sm:max-w-lg mx-auto">
        <DialogHeader>
          <DialogTitle>Workout Focus</DialogTitle>
          <DialogDescription>
            Suggestions come from your saved workouts. Changing the focus here
            affects only this workout. To rename a focus across history, go to
            Workouts.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <GenericCombobox
            options={workingWorkoutsFocus} // Use working list that can include manually created values
            selected={selectedWorkoutFocus?.name ?? field.state.value ?? ""}
            ariaLabel="Workout focus options"
            inputAriaLabel="Workout focus search"
            onChange={handleSelect}
            onCreate={handleAppendGroup}
            validateCreate={(value) =>
              validateWorkoutText(value.trim(), "Workout focus")
            }
          />
          <div className="flex gap-2">
            <Button
              className="flex-1 py-4 text-base font-semibold rounded-lg"
              disabled={
                !selectedWorkoutFocus?.name.trim() ||
                selectedWorkoutFocus?.name === field.state.value
              }
              onClick={handleAddWorkoutFocus}
            >
              Add today's focus
            </Button>
            {field.state.value && (
              <Button
                type="button"
                variant="outline"
                aria-label="Clear workout focus"
                className="px-4 py-4 text-base font-semibold rounded-lg"
                onClick={() => {
                  handleReset();
                  closeButtonRef.current?.focus();
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        <DialogFooter className="sm:justify-start">
          <DialogClose asChild>
            <Button
              ref={closeButtonRef}
              type="button"
              variant="outline"
            >
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
