import { workoutTextError } from "@/lib/workout-text";
import { featureFlags } from "@/lib/feature-flags";
import { format, startOfWeek } from "date-fns";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import { toast } from "sonner";
import type {
  RecommendationResult,
  WorkoutCreateWorkoutRequest,
  WorkoutNewWorkoutContextResponse,
} from "@/client";
import { postAiConversationsByIdLatestWorkoutDraftLog } from "@/client";
import { showErrorToast } from "@/lib/errors";
import { invalidateTrainingData } from "@/features/workouts/api/training-data-cache";
import {
  exercisesQueryOptions,
  type DbExercise,
} from "@/features/exercises/api/exercises";
import {
  formatExerciseGoalSummary,
  getExerciseGoal,
} from "@/features/exercises/utils/exercise-goals";
import { useSaveWorkoutForUserMutation } from "@/features/workouts/api/workouts";
import {
  getInitialValues,
  createNewWorkoutValues,
} from "@/features/workouts/components/form/form-options";
import { hasWorkoutDraftContent } from "@/features/workouts/components/form/workout-form-helpers";
import { buildWorkoutDraftFromHistory } from "@/features/workouts/utils/workout-insights";
import { buildNewWorkoutRequest } from "@/features/workouts/utils/recommendation-context";
import { useAppForm } from "@/hooks/form";
import { queryClient } from "@/lib/api/api";
import { getWorkoutByIdQueryOptions } from "@/features/workouts/api/workout-query-options";
import {
  type StoredWorkoutDraft,
  type WorkoutDraftStorage,
  withWorkoutDraftLock,
  workoutDraftStorage,
} from "@/lib/local-storage";

export function useNewWorkoutFormWorkflow({
  user,
  exercises,
  newWorkoutContext,
  draftStorage = workoutDraftStorage,
}: {
  user: ApplicationUser | null;
  exercises: DbExercise[];
  newWorkoutContext: WorkoutNewWorkoutContextResponse;
  draftStorage?: WorkoutDraftStorage;
}) {
  const navigate = useNavigate({ from: "/workouts/new" });
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  const [pendingTemplateWorkoutId, setPendingTemplateWorkoutId] = useState<
    number | null
  >(null);

  const saveWorkout = useSaveWorkoutForUserMutation(user);
  const [{ draft: initialDraft, saved: originalStoredDraft }] = useState(() =>
    getInitialValues(user?.id, draftStorage),
  );
  const ownedSnapshot = useRef(JSON.stringify(originalStoredDraft));
  const editVersion = useRef(0);
  const [localSaveProblem, setLocalSaveProblem] = useState(false);
  const {
    importedRecommendationContext: importedContext,
    chatSource: initialChatSource,
    ...initialFormValues
  } = initialDraft;
  const [originalContext, setOriginalContext] = useState(importedContext);
  const [chatSource, setChatSource] = useState(initialChatSource);
  const [initialValues, setInitialValues] =
    useState<WorkoutCreateWorkoutRequest>(initialFormValues);
  const form = useAppForm({
    defaultValues: initialValues,
    listeners: {
      onChange: ({ formApi }) => {
        editVersion.current += 1;
        const values = toStoredDraft(formApi.state.values);
        void persistDraft(values).then((saved) => setLocalSaveProblem(!saved));
      },
    },
    onSubmit: async ({ value }) => {
      const body = buildNewWorkoutRequest(value, originalContext);
      const textError = workoutTextError(body, { trim: false });
      if (textError) {
        toast.error(textError);
        return;
      }

      // Snapshot saved context before resetting the draft. Newly created exercise IDs
      // are resolved from the refreshed owned list when the action is clicked.
      const savedExerciseName = body.exercises[0]?.name;
      const assessmentWeek = format(
        startOfWeek(new Date(body.date), { weekStartsOn: 1 }),
        "yyyy-MM-dd",
      );

      const submittedVersion = editVersion.current;
      const finishSave = async () => {
        if (featureFlags.trainingGuidance && user && savedExerciseName) {
          toast.success("Workout saved successfully", {
            action: {
              label: "View assessment",
              onClick: async () => {
                try {
                  const savedExercises = await queryClient.fetchQuery({
                    ...exercisesQueryOptions(),
                    staleTime: 0,
                  });
                  const savedExercise = savedExercises.find(
                    (exercise) => exercise.name === savedExerciseName,
                  );
                  if (!savedExercise) {
                    toast.error(
                      "This exercise is no longer available for assessment.",
                    );
                    return;
                  }
                  await navigate({
                    to: "/analytics",
                    search: {
                      exerciseId: savedExercise.id,
                      assessmentWeek,
                    },
                    hash: "training-assessment",
                  });
                } catch {
                  toast.error("Could not open the assessment. Try again.");
                }
              },
            },
          });
        } else {
          toast.success("Workout saved successfully");
        }
        // The same lock guards replacement, autosave and deletion. An
        // in-flight save may not clear another tab's draft or newer edits.
        const cleared = await withWorkoutDraftLock(
          draftStorage,
          user?.id,
          () => {
            if (
              editVersion.current !== submittedVersion ||
              storedSnapshot() !== ownedSnapshot.current
            )
              return false;
            if (draftStorage.clear(user?.id) === false) return false;
            ownedSnapshot.current = storedSnapshot();
            return true;
          },
        );
        if (cleared && editVersion.current === submittedVersion) {
          setLocalSaveProblem(false);
          resetDraft(createNewWorkoutValues());
          clearSearch();
        }
      };

      if (user && chatSource) {
        try {
          const saved = await postAiConversationsByIdLatestWorkoutDraftLog({
            path: { id: chatSource.conversationId },
            body: { sourceRunId: chatSource.runId, workout: body },
          });
          const workoutId = saved.data?.workout_id;
          if (!saved.error && workoutId) {
            void invalidateTrainingData(user.id);
            if (saved.data?.already_logged) {
              toast.info(
                "This workout was already logged. Your current edits weren’t saved.",
                {
                  action: {
                    label: "Open saved workout",
                    onClick: () =>
                      void navigate({
                        to: "/workouts/$workoutId",
                        params: { workoutId },
                      }),
                  },
                },
              );
            } else {
              await finishSave();
            }
            return;
          }
          const status = saved.response?.status;
          if (status === 404 || status === 409) {
            toast.error(
              "This chat draft is no longer available to log. Your edits are still here.",
            );
          } else {
            showErrorToast(saved.error, "Could not save workout.");
          }
          return;
        } catch (error) {
          showErrorToast(error, "Could not save workout.");
          return;
        }
      }

      await saveWorkout.mutateAsync({ body }, { onSuccess: finishSave });
    },
  });

  function storedSnapshot() {
    return JSON.stringify(draftStorage.load(user?.id));
  }

  function toStoredDraft(
    values: WorkoutCreateWorkoutRequest,
  ): StoredWorkoutDraft {
    return {
      ...values,
      ...(chatSource && { chatSource }),
      ...(originalContext && {
        importedRecommendationContext: originalContext,
      }),
    };
  }

  async function persistDraft(
    draft: StoredWorkoutDraft,
    confirmedSnapshot?: string,
  ) {
    return await withWorkoutDraftLock(draftStorage, user?.id, () => {
      if (storedSnapshot() !== (confirmedSnapshot ?? ownedSnapshot.current))
        return false;
      if (draftStorage.save(draft, user?.id) === false) return false;
      ownedSnapshot.current = storedSnapshot();
      return true;
    });
  }

  async function keepLocalEdits() {
    const current = storedSnapshot();
    if (
      current !== ownedSnapshot.current &&
      !window.confirm(
        "Replace the workout in progress with the edits in this tab?",
      )
    )
      return;
    setLocalSaveProblem(
      !(await persistDraft(toStoredDraft(form.state.values), current)),
    );
  }

  function resetDraft(values: WorkoutCreateWorkoutRequest) {
    // TanStack updates options on rerender; keep the React defaults aligned with
    // reset so an untouched replacement draft is not reverted to the old one.
    setOriginalContext(undefined);
    setChatSource(undefined);
    setInitialValues(values);
    form.reset(values);
  }

  const recordRecommendation = useCallback(
    (exerciseName: string, recommendation: RecommendationResult | null) => {
      const others = (form.state.values.recommendations ?? []).filter(
        (snapshot) => snapshot.exerciseName !== exerciseName,
      );
      form.setFieldValue(
        "recommendations",
        recommendation ? [...others, { exerciseName, recommendation }] : others,
      );
    },
    [form],
  );

  const exerciseIdsByName = useMemo(() => {
    return new Map(exercises.map((exercise) => [exercise.name, exercise.id]));
  }, [exercises]);
  const latestWorkoutNote = newWorkoutContext.latestWorkoutNote;
  const focusAreaTemplates = useMemo(
    () => newWorkoutContext.focusTemplates ?? [],
    [newWorkoutContext.focusTemplates],
  );

  function getExerciseId(exerciseName: string): number | null {
    return exerciseIdsByName.get(exerciseName) ?? null;
  }

  function getExerciseGoalSummary(exerciseName: string): string | null {
    return formatExerciseGoalSummary(
      getExerciseGoal({
        exerciseId: getExerciseId(exerciseName),
        exerciseName,
      }),
    );
  }

  function clearSearch() {
    navigate({ search: {} });
  }

  const openExercise = (index: number, isNewExercise?: boolean) => {
    navigate({
      search: { exerciseIndex: index, newExercise: isNewExercise },
    });
  };

  const closeExercise = (exerciseIndex: number, newExercise?: boolean) => {
    const currentExercise = form.state.values.exercises[exerciseIndex];
    if (newExercise && currentExercise && currentExercise.sets.length === 0) {
      form.removeFieldValue("exercises", exerciseIndex);
    }
    clearSearch();
  };

  const discardNewExercise = (exerciseIndex: number, newExercise?: boolean) => {
    if (newExercise) {
      form.removeFieldValue("exercises", exerciseIndex);
    }
    clearSearch();
  };

  const loadWorkoutTemplate = async (workoutId: number) => {
    const workoutToRepeat = await queryClient.fetchQuery(
      getWorkoutByIdQueryOptions(user, workoutId),
    );
    const nextDraft = buildWorkoutDraftFromHistory(workoutToRepeat.sets);

    if (!(await persistDraft(nextDraft))) {
      toast.error("Couldn’t replace the draft. Check Workouts → In Progress.");
      return;
    }
    editVersion.current += 1;
    setLocalSaveProblem(false);
    resetDraft(nextDraft);
    clearSearch();
    toast.success("Loaded workout structure");
  };

  const repeatWorkout = async (workoutId: number) => {
    const hasDraft =
      hasWorkoutDraftContent(form.state.values) ||
      draftStorage.load(user?.id) !== null;
    if (hasDraft) {
      setPendingTemplateWorkoutId(workoutId);
      return;
    }

    await loadWorkoutTemplate(workoutId);
  };

  const replaceDraftWithPendingTemplate = async () => {
    if (pendingTemplateWorkoutId == null) {
      return;
    }

    const workoutId = pendingTemplateWorkoutId;
    setPendingTemplateWorkoutId(null);
    await loadWorkoutTemplate(workoutId);
  };

  const clearForm = async () => {
    editVersion.current += 1;
    const cleared = await withWorkoutDraftLock(draftStorage, user?.id, () => {
      if (storedSnapshot() !== ownedSnapshot.current) return true;
      if (draftStorage.clear(user?.id) === false) return false;
      ownedSnapshot.current = storedSnapshot();
      return true;
    });
    if (!cleared) {
      toast.error("Couldn’t clear this workout draft.");
      return;
    }
    setLocalSaveProblem(false);
    resetDraft(createNewWorkoutValues());
    clearSearch();
    setIsClearDialogOpen(false);
  };

  return {
    recordRecommendation,
    originalContext,
    form,
    latestWorkoutNote,
    focusAreaTemplates,
    isClearDialogOpen,
    pendingTemplateWorkoutId,
    setIsClearDialogOpen,
    setPendingTemplateWorkoutId,
    clearForm,
    localSaveProblem,
    keepLocalEdits,
    clearSearch,
    openExercise,
    closeExercise,
    discardNewExercise,
    repeatWorkout,
    replaceDraftWithPendingTemplate,
    getExerciseId,
    getExerciseGoalSummary,
  };
}
