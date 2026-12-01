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
const terminalOutcome = v.picklist(["saved", "alreadyLogged", "unavailable"]);
const envelope = v.object({
  id: v.pipe(v.string(), v.uuid()),
  revision: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  source: v.object({
    conversationId: positiveID,
    runId: v.nullable(positiveID),
  }),
  workout: v.unknown(),
  terminal: v.optional(terminalOutcome),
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
const draftChanges = new EventTarget();
const pendingSaves = new Set<string>();
const saveKey = (userId: string, source: LunaDraftSource) =>
  JSON.stringify([userId, source.conversationId, source.runId]);
const failedRetirements = new Map<
  string,
  { source: LunaDraftSource; outcome: LunaDraftOutcome }
>();

/** A confirmed save outcome after which this suggestion cannot be edited. */
export type LunaDraftOutcome = v.InferOutput<typeof terminalOutcome>;

/** Whether this document is already saving the given source, including across remounts. */
export function isLunaSavePending(
  userId: string,
  source: LunaDraftSource,
): boolean {
  return pendingSaves.has(saveKey(userId, source));
}

/** Start one save per source in this document until its response and cleanup complete. */
export function beginLunaSave(
  userId: string,
  source: LunaDraftSource,
): (() => void) | null {
  const pending = saveKey(userId, source);
  if (pendingSaves.has(pending)) return null;
  pendingSaves.add(pending);
  draftChanges.dispatchEvent(new Event(storageKey(userId)));
  return () => {
    pendingSaves.delete(pending);
    draftChanges.dispatchEvent(new Event(storageKey(userId)));
  };
}

function readDraft(key: string): LunaWorkoutDraft | null {
  const raw = window.localStorage.getItem(key);
  if (raw === null) return null;
  const result = v.safeParse(envelope, JSON.parse(raw));
  if (!result.success) return null;
  const workout = parseWorkoutDraft(result.output.workout);
  return workout ? { ...result.output, workout } : null;
}

/** Restore this account's Luna draft without touching the manual draft. */
export function loadLunaDraft(userId: string): LunaWorkoutDraft | null {
  try {
    return readDraft(storageKey(userId));
  } catch {
    return null;
  }
}

/** Listen for cross-tab writes and same-document save lifecycle changes. */
export function subscribeToLunaDraftChanges(
  userId: string,
  onChange: () => void,
): () => void {
  const key = storageKey(userId);
  function handleStorage(event: StorageEvent) {
    if (event.key === key || event.key === null) onChange();
  }
  window.addEventListener("storage", handleStorage);
  draftChanges.addEventListener(key, onChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    draftChanges.removeEventListener(key, onChange);
  };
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
      const current = readDraft(key);
      if (
        !isCurrent() ||
        current?.id !== expected?.id ||
        current?.revision !== expected?.revision ||
        current?.terminal !== expected?.terminal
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

/** Read a terminal outcome even if browser storage refused the retirement write. */
export function lunaDraftOutcome(
  userId: string,
  source: LunaDraftSource,
): LunaDraftOutcome | undefined {
  const current = loadLunaDraft(userId);
  if (current?.terminal && sameLunaSource(current.source, source))
    return current.terminal;
  const failed = failedRetirements.get(userId);
  if (failed && sameLunaSource(failed.source, source)) return failed.outcome;
  return undefined;
}

/** Clear the submitted revision, or mark newer values of that source read-only. */
export async function retireLunaDraft(
  userId: string,
  submitted: LunaWorkoutDraft,
  outcome: LunaDraftOutcome,
): Promise<boolean> {
  const key = storageKey(userId);
  let cleared = false;
  try {
    const locks = navigator.locks;
    if (!locks) {
      failedRetirements.set(userId, { source: submitted.source, outcome });
      draftChanges.dispatchEvent(new Event(key));
      return false;
    }
    cleared = await locks.request(key, () => {
      const current = readDraft(key);
      if (!current || !sameLunaSource(current.source, submitted.source))
        return false;
      if (
        current.id === submitted.id &&
        current.revision === submitted.revision &&
        !current.terminal
      ) {
        window.localStorage.removeItem(key);
        return true;
      }
      if (!current.terminal)
        window.localStorage.setItem(
          key,
          JSON.stringify({
            ...current,
            terminal: outcome === "saved" ? "alreadyLogged" : outcome,
          }),
        );
      return false;
    });
    failedRetirements.delete(userId);
  } catch {
    failedRetirements.set(userId, { source: submitted.source, outcome });
  }
  draftChanges.dispatchEvent(new Event(key));
  return cleared;
}

/** Clear only this account's Luna draft after account deletion. */
export async function clearLunaDraftForAccount(userId: string): Promise<void> {
  const key = storageKey(userId);
  const clear = () => {
    window.localStorage.removeItem(key);
    failedRetirements.delete(userId);
  };
  if (navigator.locks) await navigator.locks.request(key, clear);
  else clear();
}
