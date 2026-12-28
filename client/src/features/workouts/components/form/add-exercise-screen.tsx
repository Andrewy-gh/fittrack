import { ChevronLeft } from "lucide-react";
import type { ExercisecatalogEntry, WorkoutExerciseInput } from "@/client";
import { useVisualViewportBounds } from "@/components/ui/use-visual-viewport";
import type { DbExercise } from "@/features/exercises/api/exercises";
import {
  type ExerciseChoice,
  ExercisePicker,
} from "@/features/exercises/components/exercise-picker";
import { MOCK_VALUES } from "@/features/workouts/components/form/form-options";
import { withForm } from "@/hooks/form";

/** A catalog entry to offer as the match for the exercise just added. */
export type AddedExerciseMatch = {
  readonly exerciseId: number;
  readonly entry: ExercisecatalogEntry;
};

type AddExerciseScreenProps = {
  isDemoMode?: boolean;
  exercises: DbExercise[]; // Database exercises with guaranteed IDs
  onBack: () => void;
  onAddExercise: (index: number, match?: AddedExerciseMatch) => void;
};

function draftFor(choice: ExerciseChoice<DbExercise>): WorkoutExerciseInput {
  switch (choice.type) {
    case "own":
    case "same-name":
      return { name: choice.exercise.name, sets: [] };
    case "catalog":
      return {
        name: choice.entry.name,
        catalog_id: choice.entry.id,
        sets: [],
      };
    case "new":
      return { name: choice.name, sets: [] };
  }
}

export const AddExerciseScreen = withForm({
  defaultValues: MOCK_VALUES,
  // SAFETY: TanStack withForm spreads this empty defaults object before the props
  // supplied by every AddExerciseScreen caller, so it is only a type witness for the generic.
  props: {} as AddExerciseScreenProps,
  render: function Render({
    form,
    exercises,
    onBack,
    onAddExercise,
    isDemoMode = false,
  }) {
    const viewport = useVisualViewportBounds(true);

    return (
      <main
        id="main-content"
        className={
          viewport
            ? "fixed inset-x-0 z-50 overflow-y-auto overscroll-contain bg-background"
            : undefined
        }
        style={
          viewport
            ? { top: viewport.top, height: viewport.bottom - viewport.top }
            : undefined
        }
      >
        <div className="mx-auto flex h-full max-w-2xl flex-col gap-4 pt-[max(1rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-4 pl-[max(1rem,env(safe-area-inset-left))]">
          <div className="flex shrink-0 items-center gap-4">
            <button
              type="button"
              aria-label="Back to workout"
              onClick={onBack}
              className="relative shrink-0 cursor-pointer after:absolute after:-inset-2.5"
            >
              <ChevronLeft className="text-primary" />
            </button>
            <h1 className="min-w-0 text-2xl font-bold tracking-tight">
              Choose Exercise
            </h1>
          </div>
          <form.AppField
            name="exercises"
            mode="array"
            children={(field) => (
              <ExercisePicker
                exercises={exercises}
                isDemoMode={isDemoMode}
                ownAction="Use"
                onChoose={(choice) => {
                  field.pushValue(draftFor(choice));
                  onAddExercise(
                    field.state.value.length - 1,
                    choice.type === "same-name"
                      ? { exerciseId: choice.exercise.id, entry: choice.entry }
                      : undefined,
                  );
                }}
              />
            )}
          />
        </div>
      </main>
    );
  },
});
