import { workoutSaveError } from "@/lib/workout-text";
import { Navigate, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  useUpdateWorkoutForUserMutation,
  type WorkoutFocus,
} from "@/features/workouts/api/workouts";
import type { ApplicationUser } from "@/lib/application-user";
import { Suspense, useState } from "react";
import { useAppForm } from "@/hooks/form";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import {
  ExerciseHeader,
  ExerciseScreen,
  ExerciseSets,
} from "@/features/workouts/components/form/exercise-screen";
import { CatalogLinkOffer } from "@/features/exercises/components/catalog-link-offer";
import {
  type AddedExerciseMatch,
  AddExerciseScreen,
} from "@/features/workouts/components/form/add-exercise-screen";
import type {
  ExerciseExerciseResponse,
  WorkoutCreateWorkoutHttpBody,
  WorkoutUpdateWorkoutRequest,
} from "@/client";
import {
  ErrorBoundary,
  FullScreenErrorFallback,
} from "@/components/error-boundary";
import {
  WorkoutExerciseCards,
  type WorkoutExerciseArrayField,
  type WorkoutExerciseCard,
  WorkoutFormActions,
  useFormScreenReturnFocus,
  type WorkoutFormSectionApi,
  WorkoutMetadataFields,
} from "@/features/workouts/components/form/workout-form-sections";
import { useExerciseReorder } from "@/features/workouts/components/form/use-exercise-reorder";

function WorkoutExerciseSection({
  field,
  form,
}: {
  field: WorkoutExerciseArrayField;
  form: WorkoutFormSectionApi<WorkoutUpdateWorkoutRequest>;
}) {
  const exerciseReorder = useExerciseReorder<WorkoutExerciseCard>(
    field.state.value,
  );

  return (
    <>
      <WorkoutExerciseCards
        exercises={exerciseReorder.displayEntries}
        dataTestId="edit-workout-exercise-card"
        canEditOrder={exerciseReorder.canReorder}
        hasPendingOrderChanges={exerciseReorder.hasPendingOrderChanges}
        isReorderMode={exerciseReorder.isReorderMode}
        onCancelOrder={exerciseReorder.cancelReorder}
        onEditOrder={exerciseReorder.startReorder}
        onRemoveExercise={field.removeValue}
        onReorderExercises={exerciseReorder.moveExercise}
        onSaveOrder={() => {
          field.handleChange(exerciseReorder.commitReorder());
          toast.success("Exercise order saved");
        }}
      />

      <WorkoutFormActions
        form={form}
        isReorderMode={exerciseReorder.isReorderMode}
      />
    </>
  );
}

export function EditWorkoutPage({
  user,
  exercises,
  workout,
  workoutId,
  workoutsFocus,
  search,
}: {
  user: ApplicationUser | null;
  exercises: ExerciseExerciseResponse[];
  workout: WorkoutUpdateWorkoutRequest;
  workoutId: number;
  workoutsFocus: WorkoutFocus[];
  search: {
    addExercise?: boolean;
    exerciseIndex?: number;
    newExercise?: boolean;
  };
}) {
  const { addExercise, exerciseIndex, newExercise } = search;
  useFormScreenReturnFocus(exerciseIndex ?? (addExercise ? "add" : null));
  const navigate = useNavigate({ from: "/workouts/$workoutId/edit" });
  const [exerciseSectionVersion, setExerciseSectionVersion] = useState(0);
  const [addedMatch, setAddedMatch] = useState<
    (AddedExerciseMatch & { index: number }) | null
  >(null);
  const matchedExercise = exercises.find(
    ({ id }) => id === addedMatch?.exerciseId,
  );

  const updateWorkoutMutation = useUpdateWorkoutForUserMutation(user);

  const initialValues: WorkoutCreateWorkoutHttpBody &
    WorkoutUpdateWorkoutRequest = workout;
  const form = useAppForm({
    defaultValues: initialValues,
    onSubmit: async ({ value }) => {
      const saveError = workoutSaveError(value);
      if (saveError) {
        toast.error(saveError);
        return;
      }
      const trimmedValue: WorkoutUpdateWorkoutRequest = {
        date: value.date,
        durationSeconds: value.durationSeconds,
        exercises: value.exercises,
        notes: value.notes?.trim(),
      };
      if (value.expectedVersion !== undefined)
        trimmedValue.expectedVersion = value.expectedVersion;
      // Omit an untouched focus: another tab may have renamed it meanwhile.
      if (!user || value.workoutFocus !== initialValues.workoutFocus)
        trimmedValue.workoutFocus = value.workoutFocus?.trim();
      if (value.dateIntent !== undefined)
        trimmedValue.dateIntent = value.dateIntent;
      try {
        await updateWorkoutMutation.mutateAsync(
          {
            path: { id: workoutId },
            body: trimmedValue,
          },
          {
            onSuccess: () => {
              toast.success("Workout updated successfully");
              navigate({
                to: "/workouts/$workoutId",
                params: { workoutId },
              });
            },
          },
        );
      } catch {
        // The mutation cache shows the error. Keep the edits on screen.
      }
    },
  });

  const handleDiscardEdits = () => {
    form.reset();
    // The pending exercise order is local to the section, not part of the form.
    setExerciseSectionVersion((version) => version + 1);
    navigate({ search: {} });
  };

  // MARK: Screens
  if (addExercise) {
    return (
      <ErrorBoundary
        fallback={
          <FullScreenErrorFallback
            message="Failed to load exercise selection"
            onAction={() => navigate({ search: {} })}
            actionLabel="Go Back"
          />
        }
      >
        <Suspense
          fallback={
            <div className="fixed inset-0 flex items-center justify-center">
              <Spinner />
            </div>
          }
        >
          <AddExerciseScreen
            isDemoMode={!user}
            form={form}
            exercises={exercises}
            onAddExercise={(index, match) => {
              setAddedMatch(match ? { ...match, index } : null);
              navigate({ search: { exerciseIndex: index, newExercise: true } });
            }}
            onBack={() => navigate({ search: {} })}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (exerciseIndex !== undefined) {
    const exercises = form.state.values.exercises;

    // Validate exercise index
    if (exerciseIndex < 0 || exerciseIndex >= exercises.length) {
      return (
        <Navigate
          to="/workouts/$workoutId/edit"
          params={{ workoutId }}
          search={{}}
        />
      );
    }

    const handleExerciseBack = () => {
      const currentExercise = form.state.values.exercises[exerciseIndex];
      if (newExercise && currentExercise && currentExercise.sets.length === 0) {
        form.removeFieldValue("exercises", exerciseIndex);
      }
      navigate({ search: {} });
    };

    const handleDiscardNewExercise = () => {
      if (newExercise) {
        form.removeFieldValue("exercises", exerciseIndex);
      }
      navigate({ search: {} });
    };

    return (
      <ErrorBoundary
        fallback={
          <FullScreenErrorFallback
            message="Failed to load exercise details"
            onAction={() => navigate({ search: {} })}
            actionLabel="Go Back"
          />
        }
      >
        <Suspense
          fallback={
            <div className="fixed inset-0 flex items-center justify-center">
              <Spinner />
            </div>
          }
        >
          <ExerciseScreen
            header={
              <>
                <ExerciseHeader
                  form={form}
                  exerciseIndex={exerciseIndex}
                  onBack={handleExerciseBack}
                />
                {newExercise &&
                  addedMatch?.index === exerciseIndex &&
                  matchedExercise && (
                    <CatalogLinkOffer
                      exercise={matchedExercise}
                      entry={addedMatch.entry}
                      isLinked={
                        matchedExercise.catalog_id === addedMatch.entry.id
                      }
                      onDismiss={() => setAddedMatch(null)}
                    />
                  )}
              </>
            }
            sets={
              <ExerciseSets
                form={form}
                exerciseIndex={exerciseIndex}
                isNewExercise={newExercise}
                onDiscardNewExercise={handleDiscardNewExercise}
              />
            }
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // MARK: Render
  return (
    <ErrorBoundary
      fallback={
        <FullScreenErrorFallback message="Failed to load workout form" />
      }
    >
      <Suspense
        fallback={
          <div className="fixed inset-0 flex items-center justify-center">
            <Spinner />
          </div>
        }
      >
        <main
          id="main-content"
          className="max-w-2xl mx-auto space-y-6 px-4 pb-8"
        >
          <div className="flex items-center justify-between pt-6 pb-2">
            <div>
              <h1 className="font-bold text-2xl tracking-tight text-foreground">
                Edit Training
              </h1>
            </div>
            <div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                  >
                    <X className="w-3.5 h-3.5 mr-1.5" />
                    <span>Clear</span>
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Discard workout edits?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This discards unsaved changes and restores the saved
                      workout in the form.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handleDiscardEdits}>
                      Discard edits
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit();
            }}
          >
            <WorkoutMetadataFields
              form={form}
              workoutsFocus={workoutsFocus}
              canRenameFocus={Boolean(user && workoutsFocus.length)}
              originalDate={workout.date}
              originalDateIntent={workout.dateIntent}
            />

            {/* MARK: Exercise Cards */}
            <form.AppField
              name="exercises"
              mode="array"
              children={(field) => {
                return (
                  <WorkoutExerciseSection
                    key={exerciseSectionVersion}
                    field={field}
                    form={form}
                  />
                );
              }}
            />

            {/* MARK: Buttons */}
          </form>
        </main>
      </Suspense>
    </ErrorBoundary>
  );
}
