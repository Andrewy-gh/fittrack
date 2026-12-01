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
  type LunaWorkoutDraft,
  loadLunaDraft,
  updateLunaDraft,
} from "../utils/luna-workout-draft";

type SaveState = "saved" | "alreadyLogged" | undefined;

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
  const result = useRef<SaveState>(undefined);
  const [saveState, setSaveState] = useState<SaveState>();
  const [autosaveFailed, setAutosaveFailed] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function persist(workout: StoredWorkoutDraft) {
    if (!userId || !draft) return;
    editVersion.current += 1;
    queue.current = queue.current.then(async () => {
      const previous = owned.current;
      if (!previous) return;
      const next = { ...previous, revision: previous.revision + 1, workout };
      const saved = await updateLunaDraft(userId, previous, next);
      if (saved) owned.current = next;
      if (mounted.current) setAutosaveFailed(!saved);
    });
  }

  async function clear() {
    if (!userId || !draft) return;
    const version = editVersion.current;
    await queue.current;
    const previous = owned.current;
    if (!previous || !mounted.current) return;
    const cleared = await updateLunaDraft(
      userId,
      previous,
      null,
      () => mounted.current && editVersion.current === version,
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

  async function submit(workout: WorkoutCreateWorkoutRequest) {
    if (!userId || !draft || result.current) return;
    const version = editVersion.current;
    try {
      await queue.current;
      if (!mounted.current || editVersion.current !== version) return;
      const latest = loadLunaDraft(userId);
      const submittedDraft = owned.current;
      if (
        !latest ||
        !submittedDraft ||
        latest.id !== submittedDraft.id ||
        latest.revision !== submittedDraft.revision
      ) {
        toast.error(
          "This Luna draft changed in another tab. Reopen it from Workouts before saving.",
        );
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
        if (!mounted.current) return;
        if (saved.response?.status === 404 || saved.response?.status === 409) {
          toast.error(
            "This Luna draft is no longer available to log. Your edits are still here.",
          );
        } else {
          showErrorToast(saved.error, "Could not save workout.");
        }
        return;
      }
      void invalidateTrainingData(userId);
      const state = saved.data.already_logged ? "alreadyLogged" : "saved";
      result.current = state;
      if (!mounted.current) return;
      setSaveState(state);
      if (state === "alreadyLogged") return;

      await queue.current;
      const previous = owned.current;
      if (!previous || !mounted.current || editVersion.current !== version)
        return;
      const cleared = await updateLunaDraft(
        userId,
        previous,
        null,
        () => mounted.current && editVersion.current === version,
      );
      if (cleared && mounted.current && editVersion.current === version) {
        owned.current = undefined;
        toast.success("Workout saved successfully");
        leaveEditor();
      }
    } catch (error) {
      if (mounted.current) showErrorToast(error, "Could not save workout.");
    }
  }

  return { persist, clear, submit, saveState, autosaveFailed };
}
