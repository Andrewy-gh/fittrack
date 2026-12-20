import {
  saveAIChatLatestWorkoutDraft,
  type AIChatConversation,
} from "@/features/chat/api/ai-chat";
import { showErrorToast } from "@/lib/errors";
import { invalidateTrainingData } from "@/features/workouts/api/training-data-cache";
import { toast } from "sonner";

/** Persist the selected draft and refresh training data even if the user navigates away. */
export async function saveLatestWorkoutDraft({
  conversation,
  userId,
}: {
  userId: string;
  conversation: AIChatConversation;
}) {
  try {
    const updatedConversation = await saveAIChatLatestWorkoutDraft(
      conversation.id,
      {
        sourceRunId:
          conversation.latest_workout_draft_status?.source_run_id ?? 0,
      },
    );
    await invalidateTrainingData(userId);
    toast.success("Workout saved successfully");
    return updatedConversation;
  } catch (error) {
    showErrorToast(error, "Failed to save workout");
    return null;
  }
}
