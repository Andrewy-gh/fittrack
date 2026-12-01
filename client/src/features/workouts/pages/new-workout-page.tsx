import { Suspense, type ReactNode } from "react";
import { Link, Navigate } from "@tanstack/react-router";
import type { LunaEditorState } from "@/features/workouts/hooks/use-luna-workout-editor";
import { type WorkoutFocus } from "@/features/workouts/api/workouts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import type { ApplicationUser } from "@/lib/application-user";
import {
  type WorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";
import { type DbExercise } from "@/features/exercises/api/exercises";
import { toast } from "sonner";
import { formatWeight } from "@/lib/utils";
import {
  ErrorBoundary,
  FullScreenErrorFallback,
} from "@/components/error-boundary";
import { ExerciseContextPanel } from "@/features/workouts/components/form/exercise-context-panel";
import { ExerciseRecommendationPanel } from "@/features/workouts/components/form/exercise-recommendation-panel";
import { featureFlags } from "@/lib/feature-flags";
import { LastWorkoutNoteSection } from "@/features/workouts/components/last-workout-note-section";
import type {
  WorkoutCreateWorkoutRequest,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { AddExerciseScreen } from "@/features/workouts/components/form/add-exercise-screen";
import {
  ExerciseHeader,
  ExerciseScreen,
  ExerciseSets,
} from "@/features/workouts/components/form/exercise-screen";
import { RecentSets } from "@/features/workouts/components/form/recent-sets-display";
import { shouldShowRecentFocusAreaCard } from "@/features/workouts/components/form/workout-form-helpers";
import {
  WorkoutExerciseCards,
  type WorkoutExerciseArrayField,
  type WorkoutExerciseCard,
  WorkoutFormActions,
  type WorkoutFormSectionApi,
  WorkoutMetadataFields,
} from "@/features/workouts/components/form/workout-form-sections";
import { useExerciseReorder } from "@/features/workouts/components/form/use-exercise-reorder";
import { useNewWorkoutFormWorkflow } from "@/features/workouts/hooks/use-new-workout-form-workflow";
import { buildNewWorkoutRequest } from "@/features/workouts/utils/recommendation-context";
import type { LunaWorkoutDraft } from "@/features/workouts/utils/luna-workout-draft";
import { LoggedWeights } from "@/features/workouts/components/form/logged-weights";

function WorkoutExerciseSection({
  field,
  form,
  formatVolume,
  renderExerciseGoalSummary,
}: {
  field: WorkoutExerciseArrayField;
  form: WorkoutFormSectionApi<WorkoutCreateWorkoutRequest>;
  formatVolume: (value: number) => string;
  renderExerciseGoalSummary: (exercise: { name: string }) => ReactNode;
}) {
  const exerciseReorder = useExerciseReorder<WorkoutExerciseCard>(
    field.state.value,
  );

  return (
    <>
      <WorkoutExerciseCards
        exercises={exerciseReorder.displayEntries}
        dataTestId="new-workout-exercise-card"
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
        formatVolume={formatVolume}
        renderNameSupplement={renderExerciseGoalSummary}
      />

      <WorkoutFormActions
        form={form}
        isReorderMode={exerciseReorder.isReorderMode}
      />
    </>
  );
}

const lunaEditorMessages = {
  saving: "Saving workout…",
  saved: "Workout saved. To change it, edit it in History.",
  alreadyLogged:
    "This draft was already logged. This attempt didn’t change your workout history. To make changes, go to History.",
  unavailable:
    "This Luna draft is no longer available to log. You can still copy the values below.",
  conflict:
    "This Luna draft changed in another tab. Copy any unsaved changes below before leaving.",
};

function ReadOnlyLunaDraft({
  state,
  values,
}: {
  state: Exclude<LunaEditorState, "editing">;
  values: WorkoutCreateWorkoutRequest;
}) {
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 pb-8 pt-6">
      <h1 className="text-2xl font-bold tracking-tight">Luna Workout Draft</h1>
      <p role="status">{lunaEditorMessages[state]}</p>
      {state !== "saving" && (
        <Link
          to="/workouts"
          className="underline"
        >
          Back to Workouts
        </Link>
      )}
      <Card className="space-y-4 p-4 wrap-anywhere">
        <dl>
          <dt className="font-medium">Date</dt>
          <dd>{values.date}</dd>
          {values.workoutFocus && (
            <>
              <dt className="font-medium">Focus</dt>
              <dd>{values.workoutFocus}</dd>
            </>
          )}
          {values.notes && (
            <>
              <dt className="font-medium">Notes</dt>
              <dd className="whitespace-pre-wrap">{values.notes}</dd>
            </>
          )}
        </dl>
        <ol className="list-decimal space-y-2 pl-5">
          {values.exercises.map((exercise, index) => (
            <li key={`${index}:${exercise.name}`}>
              <p className="font-medium">{exercise.name}</p>
              <ul>
                {exercise.sets.map((set, setIndex) => (
                  <li key={setIndex}>
                    {set.setType === "warmup" ? "Warm-up" : "Working"}:{" "}
                    {set.reps} {set.reps === 1 ? "rep" : "reps"}
                    {set.weight == null ? "" : ` · ${set.weight} lb`}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </Card>
    </main>
  );
}

export type WorkoutFormSearch = {
  addExercise?: boolean;
  exerciseIndex?: number;
  newExercise?: boolean;
  lunaDraft?: string;
};

export function NewWorkoutPage({
  user,
  exercises,
  newWorkoutContext,
  workoutsFocus,
  search,
  draftStorage = workoutDraftStorage,
  lunaDraft,
}: {
  user: ApplicationUser | null; // need user for localStorage
  exercises: DbExercise[];
  newWorkoutContext: WorkoutNewWorkoutContextResponse;
  workoutsFocus: WorkoutFocus[];
  search: WorkoutFormSearch;
  draftStorage?: WorkoutDraftStorage;
  lunaDraft?: LunaWorkoutDraft;
}) {
  const { addExercise, exerciseIndex, newExercise } = search;
  const workoutForm = useNewWorkoutFormWorkflow({
    user,
    exercises,
    newWorkoutContext,
    draftStorage,
    lunaDraft,
  });
  const { form, focusAreaTemplates, latestWorkoutNote, originalContext } =
    workoutForm;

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

  // Don't mount any edit controls while locked, including exercise sub-screens
  // and their portaled dialogs, which a disabled fieldset would not cover.
  const { lunaEditorState } = workoutForm;
  if (lunaEditorState !== "editing") {
    return (
      <form.Subscribe selector={(state) => state.values}>
        {(values) => (
          <ReadOnlyLunaDraft
            state={lunaEditorState}
            values={values}
          />
        )}
      </form.Subscribe>
    );
  }

  // MARK: Screens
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
              <Spinner size="large" />
            </div>
          }
        >
          <AddExerciseScreen
            isDemoMode={!user}
            form={form}
            exercises={exercises}
            onAddExercise={workoutForm.openExercise}
            onBack={workoutForm.clearSearch}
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
          to="/workouts/new"
          search={lunaDraft ? { lunaDraft: lunaDraft.id } : {}}
        />
      );
    }

    const exerciseName = exercises[exerciseIndex]?.name;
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
              <Spinner size="large" />
            </div>
          }
        >
          <ExerciseScreen
            header={
              <ExerciseHeader
                form={form}
                exerciseIndex={exerciseIndex}
                onBack={() =>
                  workoutForm.closeExercise(exerciseIndex, newExercise)
                }
              />
            }
            contextPanel={
              <div className="space-y-4">
                <ExerciseContextPanel
                  exerciseId={exerciseId}
                  exerciseName={exerciseName}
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
            <Spinner size="large" />
          </div>
        }
      >
        <div className="max-w-md mx-auto space-y-6 px-4 pb-8">
          <div className="flex items-center justify-between pt-6 pb-2">
            <div>
              <h1 className="font-bold text-2xl tracking-tight text-foreground">
                {lunaDraft ? "Luna Workout Draft" : "Today's Training"}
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
                <span>Clear</span>
              </Button>
            </div>
          </div>
          {workoutForm.lunaAutosaveFailed && (
            <p
              role="alert"
              className="mb-4 text-sm text-destructive"
            >
              Edits in this tab aren’t saved to In Progress.
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit();
            }}
          >
            {originalContext?.recommendations !== undefined && (
              <form.Subscribe selector={(state) => state.values}>
                {(values) => (
                  <p
                    className="mb-4 text-sm text-muted-foreground"
                    role="status"
                  >
                    {buildNewWorkoutRequest(values, originalContext)
                      .recommendations !== undefined
                      ? "Original recommendation context will be saved with this unchanged workout."
                      : "The workout has changed, so its original recommendation context will not be saved. Undo all changes to restore it. The chat draft remains unchanged."}
                  </p>
                )}
              </form.Subscribe>
            )}
            <form.Subscribe
              selector={(state) =>
                !lunaDraft &&
                shouldShowRecentFocusAreaCard({
                  focusAreaTemplateCount: focusAreaTemplates.length,
                  isDirty: state.isDirty,
                  value: state.values,
                })
              }
            >
              {(showRecentFocusAreaCard) =>
                showRecentFocusAreaCard ? (
                  <Card className="mb-4 p-4">
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <p className="text-sm font-semibold text-card-foreground">
                          Start from a recent focus area
                        </p>
                        <p className="text-sm text-muted-foreground">
                          Load the most recent workout for the focus area you
                          want to train today.
                        </p>
                      </div>
                      <Select
                        onValueChange={(value) =>
                          workoutForm.repeatWorkout(Number(value))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Choose a focus area" />
                        </SelectTrigger>
                        <SelectContent>
                          {focusAreaTemplates.map((template) => (
                            <SelectItem
                              key={template.focus}
                              value={String(template.workoutId)}
                            >
                              {template.focus}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </Card>
                ) : null
              }
            </form.Subscribe>

            {latestWorkoutNote && (
              <div className="mb-4">
                <LastWorkoutNoteSection
                  title="Last Workout Note"
                  note={latestWorkoutNote.note}
                  dateLabel={latestWorkoutNote.date}
                />
              </div>
            )}

            <WorkoutMetadataFields
              form={form}
              workoutsFocus={workoutsFocus}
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
                    field={field}
                    form={form}
                    formatVolume={formatWeight}
                    renderExerciseGoalSummary={renderExerciseGoalSummary}
                  />
                );
              }}
            />

            {/* MARK: Buttons */}
          </form>
        </div>
        <AlertDialog
          open={workoutForm.isClearDialogOpen}
          onOpenChange={workoutForm.setIsClearDialogOpen}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Clear workout draft?</AlertDialogTitle>
              <AlertDialogDescription>
                This removes the current workout draft from the form and local
                storage.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={workoutForm.clearForm}>
                Clear draft
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog
          open={workoutForm.pendingTemplateWorkoutId !== null}
          onOpenChange={(open) => {
            if (!open) {
              workoutForm.setPendingTemplateWorkoutId(null);
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Replace current draft?</AlertDialogTitle>
              <AlertDialogDescription>
                Loading this focus-area template will replace the workout draft
                already in progress.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep current draft</AlertDialogCancel>
              <AlertDialogAction
                onClick={workoutForm.replaceDraftWithPendingTemplate}
              >
                Replace draft
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Suspense>
    </ErrorBoundary>
  );
}
