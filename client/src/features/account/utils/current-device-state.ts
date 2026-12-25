import { clearAllResumeCursors } from "@/features/chat/utils/chat-resume";
import { clearAccountExerciseGoals } from "@/features/exercises/utils/exercise-goals";
import { clearDemoData } from "@/lib/demo-data/storage";
import { clearWorkoutDraftsForDevice } from "@/lib/local-storage";

export function clearCurrentDeviceAccountState(userId?: string): void {
  if (userId) clearAccountExerciseGoals(userId);
  clearWorkoutDraftsForDevice(userId);
  clearDemoData();
  clearAllResumeCursors();
}
