import {
  clockSchema,
  timingSchema,
  type WorkoutClock,
} from "@/features/workouts/utils/timing";
import { WorkoutDateIntentSchema } from "@/features/workouts/utils/workout-day";
import type { WorkoutCreateWorkoutHttpBody } from "../client/types.gen";
import * as v from "valibot";
import { useCallback, useMemo, useSyncExternalStore } from "react";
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
  /** Set on the first save attempt so that a retry cannot log this draft twice. */
  saveKey?: string;
  clock?: WorkoutClock;
  importedRecommendationContext?: ImportedRecommendationContext;
};

export type WorkoutDraftStorage = {
  save: (data: StoredWorkoutDraft, userId?: string) => boolean;
  load: (userId?: string) => StoredWorkoutDraft | null;
  clear: (userId?: string) => void;
};

const WorkoutSetSchema = v.object({
  timing: v.optional(timingSchema),
  reps: v.number(),
  weight: v.optional(v.number()),
  setType: v.picklist(["warmup", "working", "timed"]),
});

const WorkoutExerciseSchema = v.object({
  catalog_id: v.optional(v.string()),
  name: v.string(),
  sets: v.array(WorkoutSetSchema),
});

const WorkoutValuesSchema = v.object({
  dateIntent: v.optional(v.nullable(WorkoutDateIntentSchema)),
  date: v.string(),
  notes: v.optional(v.string()),
  workoutFocus: v.optional(v.string()),
  exercises: v.array(WorkoutExerciseSchema),
});

const WorkoutDraftSchema = v.object({
  assistantDraftId: v.optional(v.string()),
  saveKey: v.fallback(v.optional(v.pipe(v.string(), v.uuid())), undefined),
  clock: v.optional(v.fallback(v.optional(clockSchema), undefined)),
  durationSeconds: v.optional(v.number()),
  importedRecommendationContext: v.optional(
    v.object({
      baseline: WorkoutValuesSchema,
      recommendations: v.optional(v.array(recommendationSnapshotSchema)),
    }),
  ),
  ...WorkoutValuesSchema.entries,
  recommendations: v.optional(
    v.fallback(v.array(recommendationSnapshotSchema), []),
  ),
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
    ...(result.output.assistantDraftId && {
      assistantDraftId: result.output.assistantDraftId,
    }),
    ...(result.output.saveKey && { saveKey: result.output.saveKey }),
    ...(result.output.clock && { clock: result.output.clock }),
    ...(result.output.durationSeconds && {
      durationSeconds: result.output.durationSeconds,
    }),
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
  keyFor = getStorageKey,
): WorkoutDraftStorage {
  return {
    save(data, userId) {
      if (!storage) return false;
      try {
        writeDraft(storage, keyFor(userId), JSON.stringify(data));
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
        const saved = storage.getItem(keyFor(userId));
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
        removeDraft(storage, keyFor(userId));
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

// Editors own one copy for their lifetime. Only starting a workout changes the resume link.
const assistantPointer = (userId: string) => `assistant-workout-copy-${userId}`;
const assistantCopyKey = (userId: string, id: string) =>
  `assistant-workout-data:${encodeURIComponent(userId)}:${id}`;

export function assistantCopyStorage(
  userId: string,
  id: string,
): WorkoutDraftStorage {
  const storage = getBrowserStorage();
  const key = assistantCopyKey(userId, id);
  const copy = createWorkoutDraftStorage(storage, () => key);
  const active = () =>
    readRawDraft(storage, assistantPointer(userId)) === id &&
    readRawDraft(storage, key) !== null;
  return {
    load: () => (active() ? copy.load() : null),
    save(workout) {
      return active() && copy.save(workout);
    },
    clear() {
      copy.clear();
    },
  };
}

export async function startWorkoutDraft(
  userId: string,
  workout: StoredWorkoutDraft,
): Promise<{ id: string } | "occupied" | "unavailable"> {
  const storage = getBrowserStorage();
  if (!storage) return "unavailable";
  const pointer = assistantPointer(userId);
  try {
    const raw = JSON.stringify(workout);
    if (!deserializeDraft(raw)) return "unavailable";
    const start = (): { id: string } | "occupied" | "unavailable" => {
      const current = storage.getItem(pointer);
      if (
        storage.getItem(getStorageKey(userId)) !== null ||
        (current && storage.getItem(assistantCopyKey(userId, current)) !== null)
      )
        return "occupied";
      const id = crypto.randomUUID();
      const key = assistantCopyKey(userId, id);
      writeDraft(storage, pointer, id);
      writeDraft(storage, key, raw);
      return storage.getItem(key) === raw ? { id } : "unavailable";
    };
    return navigator.locks
      ? await navigator.locks.request(pointer, start)
      : start();
  } catch {
    return "unavailable";
  }
}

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
    const raw = readRawDraft(getBrowserStorage(), getLunaStorageKey(userId));
    return raw ? deserializeLunaDraft(raw) : null;
  },
  save(userId: string, draft: LunaWorkoutDraft): boolean {
    try {
      const storage = getBrowserStorage();
      if (!storage) return false;
      writeDraft(storage, getLunaStorageKey(userId), JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  },
  clear(userId: string): void {
    try {
      const storage = getBrowserStorage();
      if (storage) removeDraft(storage, getLunaStorageKey(userId));
    } catch (error) {
      console.warn("Failed to clear Luna workout draft:", error);
    }
  },
};

function getLunaStorageKey(userId: string) {
  return `luna-workout-form-data-${userId}`;
}

function deserializeLunaDraft(raw: string): LunaWorkoutDraft | null {
  try {
    const parsed = v.safeParse(
      v.object({
        conversationId: v.pipe(v.number(), v.integer(), v.minValue(1)),
        sourceRunId: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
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
}

function readRawDraft(storage: StorageLike | undefined, key: string) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function draftChangeEvent(key: string) {
  return `fittrack:draft-change:${key}`;
}

function notifyDraftChange(storage: StorageLike, key: string) {
  // A native storage event only reaches other tabs. Ignore injected stores.
  if (storage === getBrowserStorage()) {
    window.dispatchEvent(new Event(draftChangeEvent(key)));
  }
}

function writeDraft(storage: StorageLike, key: string, raw: string) {
  // Read the real slot: another tab may have changed it since the last save.
  // Changed drafts still write synchronously, with no pending data to flush.
  if (readRawDraft(storage, key) === raw) return;
  storage.setItem(key, raw);
  notifyDraftChange(storage, key);
}

function removeDraft(storage: StorageLike, key: string) {
  storage.removeItem(key);
  notifyDraftChange(storage, key);
}

function emptyDraftSnapshot() {
  return null;
}

function useRawDraft(key: string | null) {
  const snapshot = useCallback(
    () => (key === null ? null : readRawDraft(getBrowserStorage(), key)),
    [key],
  );
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (key === null) return () => {};
      const event = draftChangeEvent(key);
      function onStorage(change: StorageEvent) {
        if (
          (change.key === key || change.key === null) &&
          change.storageArea === getBrowserStorage()
        ) {
          onChange();
        }
      }
      window.addEventListener(event, onChange);
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener(event, onChange);
        window.removeEventListener("storage", onStorage);
      };
    },
    [key],
  );
  return useSyncExternalStore(subscribe, snapshot, emptyDraftSnapshot);
}

/** Subscribe to the workout resume links without re-parsing unchanged drafts. */
export function useWorkoutDraftStatus(userId?: string) {
  const manualRaw = useRawDraft(getStorageKey(userId));
  const copyId = useRawDraft(userId ? assistantPointer(userId) : null);
  const copyRaw = useRawDraft(
    userId && copyId ? assistantCopyKey(userId, copyId) : null,
  );
  const lunaRaw = useRawDraft(userId ? getLunaStorageKey(userId) : null);
  const assistant = useMemo(
    () => (copyRaw ? deserializeDraft(copyRaw) : null),
    [copyRaw],
  );
  const manual = useMemo(
    () => (manualRaw ? deserializeDraft(manualRaw) : null),
    [manualRaw],
  );
  const luna = useMemo(
    () => (lunaRaw ? deserializeLunaDraft(lunaRaw) : null),
    [lunaRaw],
  );
  const sessions = [];
  if (assistant && copyId)
    sessions.push({
      label: "Resume assistant workout",
      title: assistant.workoutFocus || "Assistant workout",
      search: { assistantCopy: copyId },
    });
  if (manual)
    sessions.push({
      label: "Resume manual workout",
      title: manual.workoutFocus || "Manual workout",
      search: {},
    });
  if (luna)
    sessions.push({
      label: "Resume Luna workout draft",
      title: luna.workout.workoutFocus || "Luna workout",
      search: { lunaDraft: lunaDraftId(luna) },
    });
  return {
    sessions,
    assistantDraftId: assistant?.assistantDraftId,
    blockedBy: assistant || manual ? sessions[0]?.title : undefined,
  };
}

/** Clear this device's demo drafts and the requested account's drafts, notifying the workout list. */
export function clearWorkoutDraftsForDevice(userId?: string): void {
  if (typeof window === "undefined") return;
  // Account deletion must surface blocked storage so the owner can retry cleanup.
  const storage = window.localStorage;
  removeDraft(storage, getStorageKey());
  if (!userId) return;
  removeDraft(storage, getStorageKey(userId));
  removeDraft(storage, getLunaStorageKey(userId));
  const prefix = assistantCopyKey(userId, "");
  for (const key of Object.keys(storage)) {
    if (key.startsWith(prefix)) removeDraft(storage, key);
  }
  removeDraft(storage, assistantPointer(userId));
}
