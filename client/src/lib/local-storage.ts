import type { WorkoutCreateWorkoutHttpBody } from "../client/types.gen";
import * as v from "valibot";
import { recommendationSnapshotSchema } from "@/features/workouts/utils/recommendation-context";

const STORAGE_KEY = "workout-entry-form-data";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const getStorageKey = (userId?: string): string => {
  return userId ? `${STORAGE_KEY}-${userId}` : STORAGE_KEY;
};

export type ImportedRecommendationContext = {
  baseline: WorkoutCreateWorkoutHttpBody;
  recommendations?: WorkoutCreateWorkoutHttpBody["recommendations"];
};

export type StoredWorkoutDraft = WorkoutCreateWorkoutHttpBody & {
  importedRecommendationContext?: ImportedRecommendationContext;
};

export type WorkoutDraftStorage = {
  save: (data: StoredWorkoutDraft, userId?: string) => void;
  load: (userId?: string) => StoredWorkoutDraft | null;
  clear: (userId?: string) => void;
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

const WorkoutDateIntentSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("instant") }),
  v.strictObject({
    kind: v.literal("calendar"),
    date: v.pipe(
      v.string(),
      v.regex(/^\d{4}-\d{2}-\d{2}$/),
      v.check((value) => {
        const parsed = new Date(`${value}T00:00:00Z`);
        return (
          !Number.isNaN(parsed.valueOf()) &&
          parsed.toISOString().slice(0, 10) === value
        );
      }),
    ),
  }),
]);

const WorkoutValuesSchema = v.object({
  dateIntent: v.optional(v.nullable(WorkoutDateIntentSchema)),
  date: v.string(),
  notes: v.optional(v.string()),
  workoutFocus: v.optional(v.string()),
  exercises: v.array(WorkoutExerciseSchema),
});

const WorkoutDraftSchema = v.object({
  importedRecommendationContext: v.optional(
    v.object({
      baseline: WorkoutValuesSchema,
      recommendations: v.optional(v.array(recommendationSnapshotSchema)),
    }),
  ),
  dateIntent: v.optional(v.nullable(WorkoutDateIntentSchema)),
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

  const draft: StoredWorkoutDraft = {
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
  if (result.output.dateIntent !== undefined)
    draft.dateIntent = result.output.dateIntent;
  return draft;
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
      if (!storage) {
        return;
      }

      try {
        storage.setItem(getStorageKey(userId), JSON.stringify(data));
      } catch (error) {
        console.warn("Failed to save to localStorage:", error);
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
      if (!storage) {
        return;
      }

      try {
        storage.removeItem(getStorageKey(userId));
      } catch (error) {
        console.warn("Failed to clear localStorage:", error);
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

/** A workout form tied to the exact Luna conversation draft it came from. */
export type LunaWorkoutDraft = {
  conversationId: number;
  sourceRunId: number | null;
  workout: StoredWorkoutDraft;
};

/** Stable route identity; an old URL must never open a replacement draft. */
export function lunaDraftId(draft: Omit<LunaWorkoutDraft, "workout">): string {
  return `${draft.conversationId}:${draft.sourceRunId ?? 0}`;
}

/** Separate from manual and demo drafts; only authenticated users have this slot. */
export const lunaWorkoutDraftStorage = {
  load(userId: string): LunaWorkoutDraft | null {
    try {
      const raw = getBrowserStorage()?.getItem(
        `luna-workout-form-data-${userId}`,
      );
      if (!raw) return null;
      const parsed = v.safeParse(
        v.object({
          conversationId: v.pipe(v.number(), v.integer(), v.minValue(1)),
          sourceRunId: v.nullable(
            v.pipe(v.number(), v.integer(), v.minValue(1)),
          ),
          workout: v.unknown(),
        }),
        JSON.parse(raw),
      );
      if (!parsed.success) return null;
      const workout = parseWorkoutDraft(parsed.output.workout);
      return workout ? { ...parsed.output, workout } : null;
    } catch {
      return null;
    }
  },
  save(userId: string, draft: LunaWorkoutDraft): boolean {
    try {
      const storage = getBrowserStorage();
      if (!storage) return false;
      storage.setItem(
        `luna-workout-form-data-${userId}`,
        JSON.stringify(draft),
      );
      return true;
    } catch {
      return false;
    }
  },
  clear(userId: string): void {
    try {
      getBrowserStorage()?.removeItem(`luna-workout-form-data-${userId}`);
    } catch (error) {
      console.warn("Failed to clear Luna workout draft:", error);
    }
  },
};

export const clearLocalStorage = (
  userId?: string,
  draftStorage: WorkoutDraftStorage = workoutDraftStorage,
) => {
  draftStorage.clear(userId);
};
