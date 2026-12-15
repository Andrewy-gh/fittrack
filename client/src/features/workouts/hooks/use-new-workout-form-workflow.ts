import { useStore } from "@tanstack/react-form";
import { useEditorAlerts } from "./use-workout-alerts";
import {
  maxSeconds,
  withWorkoutTime,
  type ClockControl,
} from "../utils/timing";
import type { AssistantTarget } from "@/client/types.gen";
import { targetSummary } from "@/features/exercises/api/targets";
import { workoutTextError } from "@/lib/workout-text";
import { featureFlags } from "@/lib/feature-flags";
import { format, startOfWeek } from "date-fns";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import { toast } from "sonner";
import { postAiConversationsByIdLatestWorkoutDraftLog } from "@/client";
import { isApiError, showErrorToast } from "@/lib/errors";
import { invalidateTrainingData } from "@/features/workouts/api/training-data-cache";
import type {
  RecommendationResult,
  WorkoutCreateWorkoutHttpBody,
  WorkoutNewWorkoutContextResponse,
} from "@/client";
import type { DbExercise } from "@/features/exercises/api/exercises";
import { getExerciseListQueryOptions } from "@/features/exercises/api/exercise-query-options";
import { getExerciseGoalSummary as readGoalSummary } from "@/features/exercises/utils/exercise-goals";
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
import { stackClientApp } from "@/stack";
import { getLocalDevAuthHeaderValue } from "@/lib/local-dev-auth";
import {
  getWorkoutByIdQueryOptions,
  getWorkoutListQueryOptions,
} from "@/features/workouts/api/workout-query-options";
import {
  type WorkoutDraftStorage,
  type LunaWorkoutDraft,
  lunaDraftId,
  lunaWorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";

declare module "@tanstack/react-router" {
  interface HistoryState {
    fromWorkoutOverview?: boolean;
  }
}

type LunaLogState =
  | { status: "editing" }
  | { status: "logging" }
  | { status: "stale_draft" }
  | { status: "returning"; conversationId: number }
  | { status: "awaiting_return"; conversationId: number };

export function useNewWorkoutFormWorkflow({
  targets,
  user,
  exercises,
  newWorkoutContext,
  draftStorage = workoutDraftStorage,
  assistantCopy,
  lunaEditor,
}: {
  targets?: AssistantTarget[];
  user: ApplicationUser | null;
  exercises: DbExercise[];
  newWorkoutContext: WorkoutNewWorkoutContextResponse;
  draftStorage?: WorkoutDraftStorage;
  assistantCopy?: string;
  lunaEditor?: { userId: string; draft: LunaWorkoutDraft };
}) {
  const router = useRouter();
  const navigate = useNavigate({ from: "/workouts/new" });
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  const [lunaLogState, setLunaLogState] = useState<LunaLogState>({
    status: "editing",
  });
  const lunaLogStateRef = useRef(lunaLogState);
  const [pendingTemplateWorkoutId, setPendingTemplateWorkoutId] = useState<
    number | null
  >(null);

  function transitionLunaLogState(next: LunaLogState) {
    lunaLogStateRef.current = next;
    setLunaLogState(next);
  }

  const saveWorkout = useSaveWorkoutForUserMutation(user);
  const [initialDraft] = useState(
    () => lunaEditor?.draft.workout ?? getInitialValues(user?.id, draftStorage),
  );
  const {
    assistantDraftId: sourceId,
    clock: initialClock,
    importedRecommendationContext: importedContext,
    ...initialFormValues
  } = initialDraft;
  const assistantDraftId = assistantCopy ? sourceId : undefined;
  const [originalContext, setOriginalContext] = useState(importedContext);
  const [initialValues, setInitialValues] =
    useState<WorkoutCreateWorkoutHttpBody>(initialFormValues);
  const [clock, setClock] = useState(initialClock);
  const clockRef = useRef(initialClock);
  // A timer reset can restore the original clock while retaining new sets.
  // Compare the complete persisted draft, including its identity for Luna.
  function snapshot() {
    return JSON.stringify(
      lunaEditor
        ? lunaWorkoutDraftStorage.load(lunaEditor.userId)
        : draftStorage.load(user?.id),
    );
  }
  const [initialSnapshot] = useState(snapshot);
  const saved = useRef(initialSnapshot);
  const [isCurrent] = useState(() => () => snapshot() === saved.current);
  const alerts = useEditorAlerts(
    clock,
    lunaEditor
      ? "luna:" + lunaDraftId(lunaEditor.draft)
      : assistantCopy
        ? "copy:" + assistantCopy
        : "manual",
    isCurrent,
  );
  function staleDraft() {
    if (isCurrent()) return false;
    toast.error("Another tab changed this workout. Reload before editing.", {
      id: "workout-changed",
    });
    return true;
  }
  function persistDraft(values: WorkoutCreateWorkoutHttpBody) {
    if (staleDraft()) return;
    const workout = {
      ...values,
      ...(assistantDraftId && { assistantDraftId }),
      ...(clockRef.current && { clock: clockRef.current }),
      ...(originalContext && {
        importedRecommendationContext: originalContext,
      }),
    };
    if (lunaEditor && lunaLogStateRef.current.status !== "editing") return;
    const written = lunaEditor
      ? lunaWorkoutDraftStorage.save(lunaEditor.userId, {
          ...lunaEditor.draft,
          workout,
        })
      : draftStorage.save(workout, user?.id);
    if (written) saved.current = snapshot();
    else toast.error("Could not store changes to this draft on this device.");
  }
  const form = useAppForm({
    defaultValues: initialValues,
    listeners: {
      onChange: ({ formApi }) => {
        persistDraft(formApi.state.values);
      },
    },
    onSubmit: async ({ value }) => {
      if (assistantCopy && !draftStorage.load(user?.id)) {
        toast.error(
          "This copy is no longer active. Open Workouts to see your current draft.",
        );
        return;
      }
      if (staleDraft()) return;
      const current = clockRef.current;
      if (current?.phase.type === "active") {
        toast.error("Finish or cancel the active set before saving.");
        return;
      }
      // An unchanged retry must send the same elapsed time, even after reload.
      const submissionClock =
        assistantDraftId && current && current.pausedAt === undefined
          ? { ...current, pausedAt: Date.now() }
          : current;
      const body = buildNewWorkoutRequest(
        withWorkoutTime(value, submissionClock),
        originalContext,
      );
      if (assistantDraftId) body.assistantDraftId = assistantDraftId;
      if (body.durationSeconds && body.durationSeconds > maxSeconds) {
        toast.error(
          "Pause and correct the workout time before saving. The maximum is seven days.",
        );
        return;
      }
      const textError = workoutTextError(body, { trim: false });
      if (textError) {
        toast.error(textError);
        return;
      }

      if (lunaEditor) {
        await logLunaWorkout(lunaEditor, body);
        return;
      }

      // Snapshot saved context before resetting the draft. Newly created exercise IDs
      // are resolved from the refreshed owned list when the action is clicked.
      const savedExerciseName = body.exercises[0]?.name;
      const calendarDay =
        body.dateIntent?.kind === "calendar" ? body.dateIntent.date : undefined;
      const assessmentWeek = format(
        startOfWeek(
          new Date(calendarDay ? `${calendarDay}T00:00:00` : body.date),
          {
            weekStartsOn: 1,
          },
        ),
        "yyyy-MM-dd",
      );

      if (submissionClock !== current) {
        clockRef.current = submissionClock;
        setClock(submissionClock);
        alerts?.cancel();
        persistDraft(value);
      }
      const submitted = saved.current;
      // A rejected mutation already surfaces the API error through the mutation cache.
      // Leave the form mounted and retryable without rejecting the submit event.
      const request = saveWorkout.mutateAsync(
        { body },
        {
          onSuccess: () => {
            // The request only saved the submitted snapshot. A different tab
            // may already have recorded another set and started a new rest.
            if (snapshot() !== submitted) {
              toast.success("Workout saved. Newer draft changes were kept.");
              void navigate({ to: "/workouts", replace: true });
              return;
            }
            if (featureFlags.trainingGuidance && user && savedExerciseName) {
              toast.success("Workout saved successfully", {
                action: {
                  label: "View assessment",
                  onClick: async () => {
                    try {
                      const currentUserId = async () =>
                        (await stackClientApp?.getUser())?.id ??
                        getLocalDevAuthHeaderValue();
                      if ((await currentUserId()) !== user.id) {
                        throw new Error("Session changed");
                      }
                      const savedExercises = await queryClient.fetchQuery({
                        ...getExerciseListQueryOptions(user),
                        staleTime: 0,
                      });
                      if ((await currentUserId()) !== user.id) {
                        throw new Error("Session changed");
                      }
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
            alerts?.cancel();
            if (assistantCopy) {
              void navigate({ to: "/workouts", replace: true });
              return;
            }
            draftStorage.clear(user?.id);
            resetDraft(createNewWorkoutValues());
            clearSearch();
          },
        },
      );
      try {
        await request;
      } catch (error) {
        if (!assistantCopy) throw error;
        // The write may have committed even though the response was lost.
        if (user) {
          void queryClient.invalidateQueries({
            queryKey: getWorkoutListQueryOptions(user).queryKey,
          });
          void queryClient.invalidateQueries({
            queryKey: ["assistant-drafts", user.id],
          });
        }
        return;
      }
      // Per-call callbacks stop when the editor unmounts. Finish storage work
      // here without redirecting a user who already left or clearing newer edits.
      if (assistantCopy && user) {
        if (snapshot() === submitted) draftStorage.clear(user.id);
        if (assistantDraftId)
          void queryClient.invalidateQueries({
            queryKey: ["assistant-drafts", user.id],
          });
      }
    },
  });

  const timer: ClockControl = {
    alerts,
    generatedWorkout: Boolean(assistantCopy || lunaEditor),
    clock,
    saving: useStore(form.store, (state) => state.isSubmitting),
    hasTimedSets: useStore(form.store, (state) =>
      state.values.exercises.some((exercise) =>
        exercise.sets.some((set) => !!set.timing),
      ),
    ),
    reset() {
      if (staleDraft()) return;
      const current = clockRef.current;
      if (
        form.state.isSubmitting ||
        current?.pausedAt === undefined ||
        current.phase.type === "active"
      )
        return;
      alerts?.cancel();
      clockRef.current = undefined;
      setClock(undefined);
      // A restored duration would otherwise be saved even with no live clock.
      if (form.state.values.durationSeconds !== undefined)
        form.setFieldValue("durationSeconds", undefined);
      persistDraft(form.state.values);
    },
    change(next, exercises) {
      if (form.state.isSubmitting || staleDraft()) return;
      alerts?.prepare();
      clockRef.current = next;
      setClock(next);
      if (exercises) form.setFieldValue("exercises", exercises);
      persistDraft(form.state.values);
    },
  };

  function clearLunaDraft({ userId, draft }: NonNullable<typeof lunaEditor>) {
    if (!isCurrent()) return;
    alerts?.cancel();
    const stored = lunaWorkoutDraftStorage.load(userId);
    if (stored && lunaDraftId(stored) === lunaDraftId(draft)) {
      lunaWorkoutDraftStorage.clear(userId);
    }
  }

  async function runReturnToLunaChat(conversationId: number) {
    try {
      await navigate({
        to: "/chat",
        search: { conversationId: String(conversationId) },
        replace: true,
      });
    } catch (error) {
      showErrorToast(error, "Could not return to Luna chat. Try again.");
    } finally {
      // If navigation succeeded, this route unmounts. If it threw or was
      // superseded by another navigation, allow retrying only the return.
      transitionLunaLogState({ status: "awaiting_return", conversationId });
    }
  }

  async function retryReturnToLunaChat() {
    const current = lunaLogStateRef.current;
    if (current.status !== "awaiting_return") {
      return;
    }

    transitionLunaLogState({
      status: "returning",
      conversationId: current.conversationId,
    });
    await runReturnToLunaChat(current.conversationId);
  }

  async function logLunaWorkout(
    editor: NonNullable<typeof lunaEditor>,
    body: WorkoutCreateWorkoutHttpBody,
  ) {
    if (lunaLogStateRef.current.status !== "editing") {
      return;
    }

    transitionLunaLogState({ status: "logging" });

    const { draft, userId } = editor;
    let alreadyLogged: boolean;
    try {
      const { data } = await postAiConversationsByIdLatestWorkoutDraftLog({
        path: { id: draft.conversationId },
        body: { sourceRunId: draft.sourceRunId, workout: body },
        throwOnError: true,
      });
      alreadyLogged = data.already_logged === true;
    } catch (error) {
      if (isApiError(error) && (error.status === 404 || error.status === 409)) {
        transitionLunaLogState({ status: "stale_draft" });
        clearLunaDraft(editor);
        toast.error(
          "This Luna draft is no longer available. Open the latest draft from chat.",
        );
        try {
          await navigate({ to: "/workouts", replace: true });
        } catch {
          // Stale draft is already cleared and announced via toast.
        }
      } else {
        transitionLunaLogState({ status: "editing" });
        showErrorToast(
          error,
          "Could not save the Luna workout. Your draft is still here.",
        );
      }
      return;
    }

    transitionLunaLogState({
      status: "returning",
      conversationId: draft.conversationId,
    });
    clearLunaDraft(editor);
    toast.success(
      alreadyLogged
        ? "This Luna workout was already logged."
        : "Workout saved successfully",
    );
    void invalidateTrainingData(userId).catch(() => {});
    await runReturnToLunaChat(draft.conversationId);
  }

  function resetDraft(values: WorkoutCreateWorkoutHttpBody) {
    // TanStack updates options on rerender; keep the React defaults aligned with
    // reset so an untouched replacement draft is not reverted to the old one.
    alerts?.cancel();
    clockRef.current = undefined;
    setClock(undefined);
    saved.current = snapshot();
    setOriginalContext(undefined);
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
    // A previous device goal is safe only after the account confirms no saved version.
    if (user && targets === undefined) return null;
    const target =
      user &&
      targets?.find((t) => t.exerciseId === getExerciseId(exerciseName));
    if (target) return targetSummary(target);
    return readGoalSummary(
      user
        ? { kind: "account", id: user.id }
        : {
            kind: "demo",
            identity: exercises.find(
              (exercise) => exercise.name === exerciseName,
            )?.goalId,
          },
      {
        exerciseId: getExerciseId(exerciseName),
        exerciseName,
      },
    );
  }

  const draftSearch = lunaEditor
    ? { lunaDraft: lunaDraftId(lunaEditor.draft) }
    : { assistantCopy };

  function clearSearch() {
    const { state, search } = router.state.location;
    if (state.fromWorkoutOverview) {
      router.history.back();
      return;
    }
    // A deep link has no known overview behind it.
    if ("exerciseIndex" in search || "addExercise" in search) {
      void navigate({ search: draftSearch, replace: true });
      return;
    }
    void navigate({ search: draftSearch });
  }

  const openExercise = (index: number, isNewExercise?: boolean) => {
    navigate({
      // The picker and exercise detail share one entry above the overview.
      replace: true,
      state: {
        fromWorkoutOverview: router.state.location.state.fromWorkoutOverview,
      },
      search: {
        ...draftSearch,
        exerciseIndex: index,
        newExercise: isNewExercise,
      },
    });
  };

  const closeExercise = (exerciseIndex: number, newExercise?: boolean) => {
    const currentExercise = form.state.values.exercises[exerciseIndex];
    if (
      newExercise &&
      currentExercise &&
      currentExercise.sets.length === 0 &&
      (clockRef.current?.phase.type !== "active" ||
        clockRef.current.phase.exerciseIndex !== exerciseIndex)
    ) {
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
    const workoutToRepeat = await queryClient.fetchQuery({
      ...getWorkoutByIdQueryOptions(user, workoutId),
      staleTime: 0,
    });
    if (workoutToRepeat.sets.length === 0) {
      toast.error("This workout has no exercises to repeat.");
      return;
    }
    const nextDraft = buildWorkoutDraftFromHistory(workoutToRepeat.sets);

    if (staleDraft()) return;
    resetDraft(nextDraft);
    if (draftStorage.save({ ...nextDraft, assistantDraftId }, user?.id))
      saved.current = snapshot();
    else toast.error("Could not store changes to this draft on this device.");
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

  const clearForm = () => {
    if (form.state.isSubmitting || staleDraft()) return;
    if (lunaEditor) {
      if (lunaLogStateRef.current.status !== "editing") return;
      clearLunaDraft(lunaEditor);
      void navigate({ to: "/workouts", replace: true });
      return;
    }
    alerts?.cancel();
    draftStorage.clear(user?.id);
    if (assistantCopy) {
      void navigate({
        to: "/workouts",
        search: { draft: assistantDraftId },
        replace: true,
      });
      return;
    }
    resetDraft(createNewWorkoutValues());
    clearSearch();
    setIsClearDialogOpen(false);
  };

  const savedLunaWorkout =
    lunaLogState.status === "returning" ||
    lunaLogState.status === "awaiting_return"
      ? {
          isReturning: lunaLogState.status === "returning",
          returnToChat: retryReturnToLunaChat,
        }
      : null;

  return {
    timer,
    assistantSaveFailed: !!assistantCopy && saveWorkout.isError,
    assistantConflict:
      !!assistantCopy &&
      isApiError(saveWorkout.error) &&
      saveWorkout.error.status === 409,
    savedLunaWorkout,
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
