import type { WorkoutCreateWorkoutRequest } from "@/client";
import type { AIWorkoutDraft } from "@/features/chat/api/ai-chat";
import type { StoredWorkoutDraft } from "@/lib/local-storage";

/** Convert a supported chat draft without losing its original recommendation context. */
export function toWorkoutFormDraft(
  draft: AIWorkoutDraft,
): StoredWorkoutDraft | null {
  if (draft.unsupportedRecommendations) return null;
  const editable: WorkoutCreateWorkoutRequest = {
    date: draft.date,
    notes: draft.notes ?? "",
    workoutFocus: draft.workoutFocus ?? "",
    exercises: draft.exercises.map((exercise) => ({
      ...exercise,
      sets: exercise.sets.map((set) => ({ ...set })),
    })),
  };
  return {
    ...editable,
    dateIntent: { kind: "calendar", date: draft.date.slice(0, 10) },
    importedRecommendationContext: {
      baseline: structuredClone(editable),
      recommendations: draft.recommendations,
    },
  };
}
