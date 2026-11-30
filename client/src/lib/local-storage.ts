import type { WorkoutCreateWorkoutRequest } from "../client/types.gen";
import * as v from "valibot";
import { recommendationSnapshotSchema } from "@/features/workouts/utils/recommendation-context";

const STORAGE_KEY = "workout-entry-form-data";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const getStorageKey = (userId?: string): string => {
  return userId ? `${STORAGE_KEY}-${userId}` : STORAGE_KEY;
};

export type ImportedRecommendationContext = {
  baseline: WorkoutCreateWorkoutRequest;
  recommendations?: WorkoutCreateWorkoutRequest["recommendations"];
};

export type ChatWorkoutDraftSource = {
  conversationId: number;
  runId: number | null;
};

export type StoredWorkoutDraft = WorkoutCreateWorkoutRequest & {
  importedRecommendationContext?: ImportedRecommendationContext;
  chatSource?: ChatWorkoutDraftSource;
};

export type WorkoutDraftStorage = {
  save: (data: StoredWorkoutDraft, userId?: string) => boolean | void;
  load: (userId?: string) => StoredWorkoutDraft | null;
  clear: (userId?: string) => boolean | void;
};

const WorkoutSetSchema = v.object({
  reps: v.number(),
  weight: v.optional(v.number()),
  setType: v.picklist(["warmup", "working"]),
});

const WorkoutExerciseSchema = v.object({
  catalog_id: v.optional(v.string()),
  name: v.string(),
  sets: v.array(WorkoutSetSchema),
});

const WorkoutValuesSchema = v.object({
  date: v.string(),
  notes: v.optional(v.string()),
  workoutFocus: v.optional(v.string()),
  exercises: v.array(WorkoutExerciseSchema),
});

const WorkoutDraftSchema = v.object({
  chatSource: v.optional(
    v.object({
      conversationId: v.pipe(v.number(), v.integer(), v.minValue(1)),
      runId: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
    }),
  ),
  importedRecommendationContext: v.optional(
    v.object({
      baseline: WorkoutValuesSchema,
      recommendations: v.optional(v.array(recommendationSnapshotSchema)),
    }),
  ),
  recommendations: v.optional(
    v.fallback(v.array(recommendationSnapshotSchema), []),
  ),
  date: v.string(),
  notes: v.optional(v.string()),
  workoutFocus: v.optional(v.string()),
  exercises: v.array(WorkoutExerciseSchema),
});

function parseWorkoutDraft(input: unknown): StoredWorkoutDraft | null {
  const result = v.safeParse(WorkoutDraftSchema, input);

  if (!result.success) {
    return null;
  }

  const date = new Date(result.output.date);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return {
    ...(result.output.chatSource && { chatSource: result.output.chatSource }),
    ...(result.output.importedRecommendationContext && {
      importedRecommendationContext:
        result.output.importedRecommendationContext,
    }),
    recommendations: result.output.recommendations,
    date: result.output.date,
    notes: result.output.notes,
    workoutFocus: result.output.workoutFocus,
    exercises: result.output.exercises,
  };
}

function deserializeDraft(rawValue: string): StoredWorkoutDraft | null {
  try {
    const parsed: unknown = JSON.parse(rawValue);
    return parseWorkoutDraft(parsed);
  } catch {
    return null;
  }
}

export function createWorkoutDraftStorage(
  storage?: StorageLike,
): WorkoutDraftStorage {
  return {
    save(data, userId) {
      if (!storage) return false;
      try {
        storage.setItem(getStorageKey(userId), JSON.stringify(data));
        return true;
      } catch (error) {
        console.warn("Failed to save to localStorage:", error);
        return false;
      }
    },
    load(userId) {
      if (!storage) {
        return null;
      }

      try {
        const saved = storage.getItem(getStorageKey(userId));
        return saved ? deserializeDraft(saved) : null;
      } catch (error) {
        console.warn("Failed to load from localStorage:", error);
        return null;
      }
    },
    clear(userId) {
      if (!storage) return false;
      try {
        storage.removeItem(getStorageKey(userId));
        return true;
      } catch (error) {
        console.warn("Failed to clear localStorage:", error);
        return false;
      }
    },
  };
}

function getBrowserStorage(): StorageLike | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    return window.localStorage;
  } catch (error) {
    console.warn("Failed to access localStorage:", error);
    return undefined;
  }
}

export const workoutDraftStorage =
  createWorkoutDraftStorage(getBrowserStorage());

/** All browser draft writers share the account's exclusive lock. No
 * compare-then-write fallback: another tab could change the slot in between.
 * Injected storage is isolated and does not need a browser lock.
 */
export async function withWorkoutDraftLock<T>(
  storage: WorkoutDraftStorage,
  userId: string | undefined,
  operation: () => T,
): Promise<T | undefined> {
  if (storage !== workoutDraftStorage) return operation();
  const locks = globalThis.navigator?.locks;
  if (!locks) return undefined;
  try {
    return await locks.request(getStorageKey(userId), operation);
  } catch {
    return undefined;
  }
}

export async function clearLocalStorage(userId?: string) {
  const clear = () => workoutDraftStorage.clear(userId);
  // On browsers without Web Locks the workout UI cannot write to the shared
  // slot. Account deletion must still clear any data left by older versions.
  if (!globalThis.navigator?.locks) {
    if (clear() === false)
      throw new Error("Could not remove local workout draft");
    return;
  }
  if (!(await withWorkoutDraftLock(workoutDraftStorage, userId, clear))) {
    throw new Error("Could not remove local workout draft");
  }
}
