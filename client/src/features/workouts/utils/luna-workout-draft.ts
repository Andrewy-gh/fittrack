import * as v from "valibot";
import {
  parseWorkoutDraft,
  type StoredWorkoutDraft,
} from "@/lib/local-storage";

const positiveID = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(1),
  v.maxValue(2147483647),
);
const envelope = v.object({
  id: v.pipe(v.string(), v.uuid()),
  revision: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  source: v.object({
    conversationId: positiveID,
    runId: v.nullable(positiveID),
  }),
  workout: v.unknown(),
});

/** Server identity of the workout suggestion, not the local editor session. */
export type LunaDraftSource = v.InferOutput<typeof envelope>["source"];

/** One persisted Luna editor, isolated from the ordinary workout draft. */
export type LunaWorkoutDraft = Omit<
  v.InferOutput<typeof envelope>,
  "workout"
> & {
  workout: StoredWorkoutDraft;
};

const storageKey = (userId: string) => `fittrack.luna-workout-draft:${userId}`;

/** Restore this account's Luna draft without touching the manual draft. */
export function loadLunaDraft(userId: string): LunaWorkoutDraft | null {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (raw === null) return null;
    const result = v.safeParse(envelope, JSON.parse(raw));
    if (!result.success) return null;
    const workout = parseWorkoutDraft(result.output.workout);
    return workout ? { ...result.output, workout } : null;
  } catch {
    return null;
  }
}

/** Listen for changes to this account’s shared Luna slot from another tab. */
export function subscribeToLunaDraftChanges(
  userId: string,
  onChange: () => void,
): () => void {
  const key = storageKey(userId);
  function handleStorage(event: StorageEvent) {
    if (event.key === key || event.key === null) onChange();
  }
  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}

/** Check server identity before resuming a draft instead of replacing it. */
export function sameLunaSource(
  a: LunaDraftSource,
  b: LunaDraftSource,
): boolean {
  return a.conversationId === b.conversationId && a.runId === b.runId;
}

/**
 * Compare and replace, update, or clear the Luna slot under one browser lock.
 * A competing tab's revisions cannot be overwritten by an older editor.
 */
export async function updateLunaDraft(
  userId: string,
  expected: LunaWorkoutDraft | null,
  next: LunaWorkoutDraft | null,
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  try {
    const locks = navigator.locks;
    if (!locks) return false;
    const key = storageKey(userId);
    return await locks.request(key, () => {
      const current = loadLunaDraft(userId);
      if (
        !isCurrent() ||
        current?.id !== expected?.id ||
        current?.revision !== expected?.revision
      )
        return false;
      if (next) window.localStorage.setItem(key, JSON.stringify(next));
      else window.localStorage.removeItem(key);
      return true;
    });
  } catch {
    return false;
  }
}

/** Clear only this account's Luna draft after account deletion. */
export async function clearLunaDraftForAccount(userId: string): Promise<void> {
  const key = storageKey(userId);
  const clear = () => window.localStorage.removeItem(key);
  if (navigator.locks) await navigator.locks.request(key, clear);
  else clear();
}
