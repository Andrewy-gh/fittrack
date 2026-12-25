import { createWorkoutDraftStorage } from "@/lib/local-storage";

export function createInMemoryWorkoutDraftStorage(
  entries = new Map<string, string>(),
) {
  return createWorkoutDraftStorage({
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  });
}
