import type { WorkoutCreateWorkoutRequest } from "@/client";
import type { AIWorkoutDraft } from "@/features/chat/api/ai-chat";
import type { StoredWorkoutDraft } from "@/lib/local-storage";

/** Import only drafts the workout form can preserve. */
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
    importedRecommendationContext: {
      baseline: structuredClone(editable),
      recommendations: draft.recommendations,
    },
  };
}
