import { useEffect, useRef, useState } from "react";
import {
  postAiConversationsByIdLatestWorkoutDraftLog,
  type WorkoutCreateWorkoutRequest,
} from "@/client";
import { invalidateTrainingData } from "@/features/workouts/api/training-data-cache";
import { showErrorToast } from "@/lib/errors";
import type { StoredWorkoutDraft } from "@/lib/local-storage";
import { toast } from "sonner";
import {
  type LunaDraftOutcome,
  type LunaWorkoutDraft,
  beginLunaSave,
  isLunaSavePending,
  loadLunaDraft,
  lunaDraftOutcome,
  retireLunaDraft,
  subscribeToLunaDraftChanges,
  updateLunaDraft,
} from "../utils/luna-workout-draft";

/** A Luna editor is mutable only while it owns the current draft and isn't saving. */
export type LunaEditorState =
  | "editing"
  | "saving"
  | "saved"
  | "alreadyLogged"
  | "unavailable"
  | "conflict";

function ownsCurrentDraft(userId: string, owned: LunaWorkoutDraft | undefined) {
  const current = loadLunaDraft(userId);
  return Boolean(
    owned &&
    current &&
    current.id === owned.id &&
    current.revision === owned.revision &&
    !current.terminal,
  );
}

/** Own autosave and explicit logging for a Luna editor without touching the manual slot. */
export function useLunaWorkoutEditor(
  userId: string | undefined,
  draft: LunaWorkoutDraft | undefined,
  leaveEditor: () => void,
) {
  const owned = useRef(draft);
  const editVersion = useRef(0);
  const queue = useRef(Promise.resolve());
  const mounted = useRef(true);
  const [editorState, setEditorState] = useState<LunaEditorState>(
    () =>
      (userId && draft ? lunaDraftOutcome(userId, draft.source) : undefined) ??
      "editing",
  );
  const phase = useRef(editorState);
  const [pending, setPending] = useState(() =>
    Boolean(userId && draft && isLunaSavePending(userId, draft.source)),
  );
  const [autosaveFailed, setAutosaveFailed] = useState(false);

  function transition(next: LunaEditorState) {
    phase.current = next;
    if (mounted.current) setEditorState(next);
  }

  useEffect(() => {
    mounted.current = true;
    if (!userId || !draft) return;
    const checkCurrentDraft = () => {
      setPending(isLunaSavePending(userId, draft.source));
      // The submitting editor applies its own response; remounts and peers
      // observe shared retirement before they can become editable again.
      if (phase.current !== "editing" && phase.current !== "conflict") return;
      const outcome = lunaDraftOutcome(userId, draft.source);
      if (outcome || !ownsCurrentDraft(userId, owned.current)) {
        phase.current = outcome ?? "conflict";
        setEditorState(phase.current);
      }
    };
    const unsubscribe = subscribeToLunaDraftChanges(userId, checkCurrentDraft);
    checkCurrentDraft();
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [userId, draft]);

  function persist(workout: StoredWorkoutDraft) {
    if (
      !userId ||
      !draft ||
      phase.current !== "editing" ||
      isLunaSavePending(userId, draft.source)
    )
      return;
    editVersion.current += 1;
    queue.current = queue.current.then(async () => {
      const previous = owned.current;
      if (!previous) return;
      const next = { ...previous, revision: previous.revision + 1, workout };
      const saved = await updateLunaDraft(userId, previous, next);
      if (saved) owned.current = next;
      if (mounted.current) setAutosaveFailed(!saved);
      if (
        !saved &&
        phase.current === "editing" &&
        !ownsCurrentDraft(userId, previous)
      ) {
        transition("conflict");
      }
    });
  }

  async function clear() {
    if (
      !userId ||
      !draft ||
      phase.current !== "editing" ||
      isLunaSavePending(userId, draft.source)
    )
      return;
    const version = editVersion.current;
    await queue.current;
    const previous = owned.current;
    if (!previous || !mounted.current || phase.current !== "editing") return;
    const cleared = await updateLunaDraft(
      userId,
      previous,
      null,
      () =>
        mounted.current &&
        phase.current === "editing" &&
        editVersion.current === version &&
        !isLunaSavePending(userId, draft.source),
    );
    if (!mounted.current) return;
    if (!cleared) {
      toast.error(
        "Couldn’t clear this draft. It may have changed in another tab.",
      );
      return;
    }
    owned.current = undefined;
    leaveEditor();
  }

  async function retireDraft(
    userId: string,
    submittedDraft: LunaWorkoutDraft,
    outcome: LunaDraftOutcome,
  ) {
    // Finish retirement before enabling navigation from the outcome screen.
    // Even if the editor unmounted, the lock protects any newer revision.
    const cleared = await retireLunaDraft(userId, submittedDraft, outcome);
    if (cleared) owned.current = undefined;
    transition(outcome);
    if (cleared && mounted.current && outcome === "saved") {
      toast.success("Workout saved successfully");
      leaveEditor();
    }
  }

  function finishSaveAttempt(userId: string) {
    if (mounted.current && phase.current === "saving") {
      transition(
        ownsCurrentDraft(userId, owned.current) ? "editing" : "conflict",
      );
    }
  }

  async function submit(workout: WorkoutCreateWorkoutRequest) {
    if (!userId || !draft || phase.current !== "editing") return;
    const finishPending = beginLunaSave(userId, draft.source);
    if (!finishPending) return;
    transition("saving");
    try {
      await queue.current;
      const submittedDraft = owned.current;
      if (!mounted.current || !submittedDraft) return;
      if (!ownsCurrentDraft(userId, submittedDraft)) {
        transition("conflict");
        return;
      }
      const saved = await postAiConversationsByIdLatestWorkoutDraftLog({
        path: { id: draft.source.conversationId },
        body: { sourceRunId: draft.source.runId, workout },
      });
      if (
        saved.error ||
        !saved.data ||
        (!saved.data.already_logged && !saved.data.workout_id)
      ) {
        if (saved.response?.status === 404 || saved.response?.status === 409) {
          await retireDraft(userId, submittedDraft, "unavailable");
        } else if (mounted.current) {
          showErrorToast(saved.error, "Could not save workout.");
        }
        return;
      }
      void invalidateTrainingData(userId);
      await retireDraft(
        userId,
        submittedDraft,
        saved.data.already_logged ? "alreadyLogged" : "saved",
      );
    } catch (error) {
      if (mounted.current) showErrorToast(error, "Could not save workout.");
    } finally {
      finishSaveAttempt(userId);
      finishPending();
    }
  }

  return {
    persist,
    clear,
    submit,
    autosaveFailed,
    editorState:
      pending && editorState === "editing" ? ("saving" as const) : editorState,
  };
}
