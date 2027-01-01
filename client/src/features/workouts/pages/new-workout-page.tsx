import { useExerciseTargets } from "@/features/exercises/api/targets";
import { Suspense, type ReactNode, useState } from "react";
import { Navigate } from "@tanstack/react-router";
import { type WorkoutFocus } from "@/features/workouts/api/workouts";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import type { ApplicationUser } from "@/lib/application-user";
import {
  type LunaWorkoutDraft,
  type WorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";
import { type DbExercise } from "@/features/exercises/api/exercises";
import { toast } from "sonner";
import {
  ErrorBoundary,
  FullScreenErrorFallback,
} from "@/components/error-boundary";
import { ExerciseContextPanel } from "@/features/workouts/components/form/exercise-context-panel";
import { ExerciseRecommendationPanel } from "@/features/workouts/components/form/exercise-recommendation-panel";
import { featureFlags } from "@/lib/feature-flags";
import { LastWorkoutNoteSection } from "@/features/workouts/components/last-workout-note-section";
import type {
  WorkoutCreateWorkoutHttpBody,
  WorkoutNewWorkoutContextResponse,
} from "@/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import { CatalogLinkOffer } from "@/features/exercises/components/catalog-link-offer";
import {
  type AddedExerciseMatch,
  AddExerciseScreen,
} from "@/features/workouts/components/form/add-exercise-screen";
import {
  ExerciseHeader,
  ExerciseScreen,
  ExerciseSets,
} from "@/features/workouts/components/form/exercise-screen";
import { RecentSets } from "@/features/workouts/components/form/recent-sets-display";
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
import { useNewWorkoutFormWorkflow } from "@/features/workouts/hooks/use-new-workout-form-workflow";
import { buildNewWorkoutRequest } from "@/features/workouts/utils/recommendation-context";
import { withWorkoutTime, type ClockControl } from "../utils/timing";
import { AlertSettings, WorkoutTimer } from "../components/form/ledger-rail";
import { LoggedWeights } from "@/features/workouts/components/form/logged-weights";

function WorkoutExerciseSection({
  timer,
  field,
  form,
  renderExerciseGoalSummary,
}: {
  timer: ClockControl;
  field: WorkoutExerciseArrayField;
  form: WorkoutFormSectionApi<WorkoutCreateWorkoutHttpBody>;
  renderExerciseGoalSummary: (exercise: { name: string }) => ReactNode;
}) {
  const active = timer.clock?.phase.type === "active";
  function updateOrder(next: WorkoutExerciseCard[]) {
    const c = timer.clock;
    if (c?.phase.type !== "rest") {
      field.handleChange(next);
      return;
    }
    const previous = field.state.value[c.phase.exerciseIndex];
    const position = previous ? next.indexOf(previous) : -1;
    timer.change(
      {
        ...c,
        phase:
          position < 0
            ? { type: "ready" }
            : { ...c.phase, exerciseIndex: position },
      },
      next,
    );
  }
  const exerciseReorder = useExerciseReorder<WorkoutExerciseCard>(
    field.state.value,
  );

  return (
    <>
      <WorkoutExerciseCards
        exercises={exerciseReorder.displayEntries}
        dataTestId="new-workout-exercise-card"
        canEditOrder={!active && exerciseReorder.canReorder}
        hasPendingOrderChanges={exerciseReorder.hasPendingOrderChanges}
        isReorderMode={exerciseReorder.isReorderMode}
        onCancelOrder={exerciseReorder.cancelReorder}
        onEditOrder={exerciseReorder.startReorder}
        onRemoveExercise={
          active
            ? undefined
            : (index) =>
                updateOrder(field.state.value.filter((_, i) => i !== index))
        }
        onReorderExercises={exerciseReorder.moveExercise}
        onSaveOrder={() => {
          updateOrder(exerciseReorder.commitReorder());
          toast.success("Exercise order saved");
        }}
        renderNameSupplement={renderExerciseGoalSummary}
      />

      <WorkoutFormActions
        activeSet={active}
        form={form}
        isReorderMode={exerciseReorder.isReorderMode}
      />
    </>
  );
}

export type WorkoutFormSearch = {
  addExercise?: boolean;
  exerciseIndex?: number;
  newExercise?: boolean;
};

export type NewWorkoutFormSearch = WorkoutFormSearch & {
  lunaDraft?: string;
  assistantCopy?: string;
};

export function NewWorkoutPage({
  user,
  exercises,
  newWorkoutContext,
  workoutsFocus,
  search,
  lunaEditor,
  draftStorage = workoutDraftStorage,
}: {
  user: ApplicationUser | null; // need user for localStorage
  exercises: DbExercise[];
  newWorkoutContext: WorkoutNewWorkoutContextResponse;
  workoutsFocus: WorkoutFocus[];
  search: NewWorkoutFormSearch;
  lunaEditor?: { userId: string; draft: LunaWorkoutDraft };
  draftStorage?: WorkoutDraftStorage;
}) {
  const { addExercise, exerciseIndex, newExercise } = search;
  useFormScreenReturnFocus(exerciseIndex ?? (addExercise ? "add" : null));
  const targets = useExerciseTargets(user?.id);
  const [addedMatch, setAddedMatch] = useState<
    (AddedExerciseMatch & { index: number }) | null
  >(null);
  const matchedExercise = exercises.find(
    ({ id }) => id === addedMatch?.exerciseId,
  );
  const workoutForm = useNewWorkoutFormWorkflow({
    assistantCopy: search.assistantCopy,
    targets:
      targets.isSuccess && targets.fetchStatus === "idle"
        ? targets.data
        : undefined,
    user,
    exercises,
    newWorkoutContext,
    draftStorage,
    lunaEditor,
  });
  const { form, latestWorkoutNote, originalContext } = workoutForm;

  const renderExerciseGoalSummary = (exercise: { name: string }) => {
    const exerciseGoalSummary = workoutForm.getExerciseGoalSummary(
      exercise.name,
    );

    if (!exerciseGoalSummary) {
      return null;
    }

    return (
      <p className="text-xs text-muted-foreground">
        Goal: {exerciseGoalSummary}
      </p>
    );
  };

  // MARK: Screens
  if (workoutForm.savedLunaWorkout) {
    const { isReturning, returnToChat } = workoutForm.savedLunaWorkout;
    return (
      <main
        id="main-content"
        className="max-w-2xl mx-auto space-y-4 px-4 py-6"
      >
        <h1 className="text-2xl font-bold">Luna workout saved</h1>
        <Button
          type="button"
          disabled={isReturning}
          onClick={returnToChat}
        >
          {isReturning ? "Returning to chat…" : "Return to chat"}
        </Button>
      </main>
    );
  }

  if (addExercise) {
    return (
      <ErrorBoundary
        fallback={
          <FullScreenErrorFallback
            message="Failed to load exercise selection"
            onAction={workoutForm.clearSearch}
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
              workoutForm.openExercise(index, true);
            }}
            onBack={workoutForm.clearSearch}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (exerciseIndex !== undefined) {
    const exercises = form.state.values.exercises;

    // Validate exercise index
    const exercise = exercises[exerciseIndex];
    if (!exercise) {
      return (
        <Navigate
          to="/workouts/new"
          search={{
            lunaDraft: search.lunaDraft,
            assistantCopy: search.assistantCopy,
          }}
        />
      );
    }

    const exerciseName = exercise.name;
    const exerciseId = workoutForm.getExerciseId(exerciseName);

    return (
      <ErrorBoundary
        fallback={
          <FullScreenErrorFallback
            message="Failed to load exercise details"
            onAction={workoutForm.clearSearch}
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
                  onBack={() =>
                    workoutForm.closeExercise(exerciseIndex, newExercise)
                  }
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
            contextPanel={
              <div className="space-y-4">
                <ExerciseContextPanel
                  goalSummary={workoutForm.getExerciseGoalSummary(exerciseName)}
                />
                {originalContext?.recommendations !== undefined ? (
                  <p className="text-sm text-muted-foreground">
                    This imported draft has original recommendation context. It
                    is saved only if the workout inputs are unchanged; return to
                    the workout to see its status.
                  </p>
                ) : (
                  featureFlags.trainingGuidance &&
                  (user && exerciseId ? (
                    <ExerciseRecommendationPanel
                      key={`${user.id}:${exerciseId}`}
                      exerciseId={exerciseId}
                      exerciseName={exerciseName}
                      userId={user.id}
                      initialSnapshot={form.state.values.recommendations?.find(
                        (snapshot) => snapshot.exerciseName === exerciseName,
                      )}
                      onChange={workoutForm.recordRecommendation}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {user
                        ? "Log this exercise once to get set suggestions next time."
                        : "Sign in to get set suggestions from your past workouts."}
                    </p>
                  ))
                )}
              </div>
            }
            recentSets={
              <RecentSets
                exerciseId={exerciseId}
                user={user}
              />
            }
            sets={
              <ExerciseSets
                timer={workoutForm.timer}
                form={form}
                exerciseIndex={exerciseIndex}
                isNewExercise={newExercise}
                onDiscardNewExercise={() =>
                  workoutForm.discardNewExercise(exerciseIndex, newExercise)
                }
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
                {lunaEditor ? "Luna workout draft" : "Today's Training"}
              </h1>
            </div>
            <div>
              <Button
                type="button"
                variant="ghost"
                onClick={() => workoutForm.setIsClearDialogOpen(true)}
                size="sm"
              >
                <X className="w-3.5 h-3.5 mr-1.5" />
                <span>
                  {search.assistantCopy ? "Discard changes" : "Clear"}
                </span>
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <WorkoutTimer
              timer={workoutForm.timer}
              overview
            />
            <AlertSettings timer={workoutForm.timer} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!form.state.isSubmitting) void form.handleSubmit();
            }}
          >
            {originalContext?.recommendations !== undefined && (
              <form.Subscribe selector={(state) => state.values}>
                {(values) => (
                  <p
                    className="mb-4 text-sm text-muted-foreground"
                    role="status"
                  >
                    {buildNewWorkoutRequest(
                      withWorkoutTime(values, workoutForm.timer.clock),
                      originalContext,
                    ).recommendations !== undefined
                      ? "Original recommendation context will be saved with this unchanged workout."
                      : "The workout has changed, so its original recommendation context will not be saved. Undo all changes to restore it. The chat draft remains unchanged."}
                  </p>
                )}
              </form.Subscribe>
            )}
            {latestWorkoutNote && (
              <div className="mb-4">
                <LastWorkoutNoteSection workoutNote={latestWorkoutNote} />
              </div>
            )}

            <WorkoutMetadataFields
              originalDate={lunaEditor && originalContext?.baseline.date}
              originalDateIntent={
                lunaEditor && originalContext?.baseline.dateIntent
              }
              form={form}
              workoutsFocus={workoutsFocus}
              canRenameFocus={Boolean(user && workoutsFocus.length)}
            />

            {user && originalContext && (
              <form.Subscribe selector={(state) => state.values}>
                {(values) => (
                  <LoggedWeights
                    userId={user.id}
                    baseline={originalContext.baseline}
                    values={values}
                    readValues={() => form.state.values}
                    updateExercises={(next) =>
                      form.setFieldValue("exercises", next)
                    }
                  />
                )}
              </form.Subscribe>
            )}

            {/* MARK: Exercise Cards */}
            <form.AppField
              name="exercises"
              children={(field) => {
                return (
                  <WorkoutExerciseSection
                    timer={workoutForm.timer}
                    field={field}
                    form={form}
                    renderExerciseGoalSummary={renderExerciseGoalSummary}
                  />
                );
              }}
            />

            {workoutForm.saveFailure && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >
                {workoutForm.saveFailure === "conflict"
                  ? "This draft has already been saved or removed. Your edits are still here. Check Workouts before discarding them."
                  : "Couldn’t confirm the save. Your edits are still here. Saving again won’t log it twice."}
              </p>
            )}
          </form>
        </main>
        <AlertDialog
          open={workoutForm.isClearDialogOpen}
          onOpenChange={workoutForm.setIsClearDialogOpen}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {search.assistantCopy
                  ? "Discard changes?"
                  : "Clear workout draft?"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {search.assistantCopy
                  ? "You’ll lose your edits on this device. This won’t remove the original suggestion from your account."
                  : "This removes the current workout draft from the form and local storage."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {search.assistantCopy ? "Keep editing" : "Cancel"}
              </AlertDialogCancel>
              <AlertDialogAction onClick={workoutForm.clearForm}>
                {search.assistantCopy ? "Discard changes" : "Clear draft"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Suspense>
    </ErrorBoundary>
  );
}
