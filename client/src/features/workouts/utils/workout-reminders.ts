import {
  getWorkoutTimer,
  putWorkoutTimer,
  type WorkouttimerCommand,
} from "@/client";

export type Deadline = { kind: "carry" | "rest"; dueAt: number };
type Intent = {
  deviceId: string;
  revision: number;
  deadline?: Deadline;
  draft?: string;
  withdrawing?: Deadline;
  rejected?: boolean;
};

const ownerKey = "fittrack.timer.subscriber";
export const timerKey = (owner?: string) =>
  "fittrack.timer." + (owner ?? "demo");

export function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function rememberSubscriber(owner: string) {
  if (!save(ownerKey, owner)) throw new Error("Cannot remember subscriber");
}

function latest(owner: string): Intent | undefined {
  try {
    return JSON.parse(read(timerKey(owner) + ".intent") ?? "null") ?? undefined;
  } catch {
    return;
  }
}

// Save only the desired state. Never write a subscription endpoint or push
// keys to app storage. A newer edit in any tab supersedes all older requests.
export function replaceReminder(
  owner: string,
  deadline?: Deadline,
  draft?: string,
) {
  const previous = latest(owner);
  if (!deadline && draft && (previous?.draft ?? "manual") !== draft) return;
  // An installation may already have a pending reminder from the preview.
  const legacyDevice = read(timerKey(owner) + ".device");
  if (!deadline && !previous?.deadline && (previous || !legacyDevice)) return;
  const intent: Intent = {
    deviceId: previous?.deviceId ?? legacyDevice ?? crypto.randomUUID(),
    revision: Math.max(
      Date.now(),
      (previous?.revision ?? Number(read(timerKey(owner) + ".revision"))) + 1,
    ),
    deadline,
    draft,
    withdrawing:
      !deadline && previous?.deadline && pushAttempted(owner, previous)
        ? previous.deadline
        : undefined,
  };
  if (!save(timerKey(owner) + ".intent", JSON.stringify(intent)))
    throw new Error("Storage unavailable");
  return intent;
}

export function currentReminder(owner: string, intent: Intent) {
  const current = latest(owner);
  return (
    current?.deviceId === intent.deviceId &&
    current.revision === intent.revision
  );
}

async function send(owner: string, body: WorkouttimerCommand) {
  await putWorkoutTimer({
    body,
    headers: { "x-fittrack-expected-user": owner },
    throwOnError: true,
  });
}

// Only the active worker can currently receive pushes. A waiting update
// with the handler installed is insufficient.
export function requireTimerWorker(registration: ServiceWorkerRegistration) {
  const worker = registration.active;
  if (!worker) return Promise.reject(new Error("Worker unavailable"));
  return new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const done = (ok: boolean) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      if (ok && registration.active === worker) resolve();
      else reject(new Error("Reload FitTrack to update the service worker"));
    };
    const timeout = window.setTimeout(() => done(false), 1500);
    channel.port1.onmessage = (event) => done(event.data === "ready");
    worker.postMessage("fittrack:timer-ready", [channel.port2]);
  });
}

export function reminderForDraft(owner: string, draft: string) {
  const current = latest(owner);
  return current?.deadline && (current.draft ?? "manual") === draft
    ? current
    : undefined;
}

export class RenewSubscription extends Error {}

export async function checkSubscription(
  sub: PushSubscription,
  owner: string,
  publicKey?: string,
) {
  const bound = sub.options?.applicationServerKey;
  if (!bound) return;
  const expected =
    publicKey ??
    (
      await getWorkoutTimer({
        headers: { "x-fittrack-expected-user": owner },
        throwOnError: true,
      })
    ).data.publicKey;
  const actual = btoa(String.fromCharCode(...new Uint8Array(bound)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  if (actual === expected) return;
  if (read(ownerKey) === owner) await sub.unsubscribe();
  throw new RenewSubscription();
}

export async function takeForeground(owner: string, intent: Intent) {
  if (!currentReminder(owner, intent) || !intent.deadline) return false;
  try {
    await send(owner, {
      action: "cancel",
      deviceId: intent.deviceId,
      revision: intent.revision,
      dueAt: intent.deadline.dueAt,
    });
    return currentReminder(owner, intent);
  } catch {
    return false;
  }
}

export async function holdReminder(owner: string, intent: Intent) {
  if (!currentReminder(owner, intent)) return false;
  await send(owner, {
    deviceId: intent.deviceId,
    revision: intent.revision,
    action: "hold",
  });
  return true;
}

export const reconciled = "fittrack:reminder-synced";
const sending = new Map<string, Promise<void>>();

export function pushAttempted(owner: string, intent: Intent) {
  return read(timerKey(owner) + ".attempt") === String(intent.revision);
}

// An ambiguous response is retried with the same revision. The server only
// accepts an exact replay while the original reminder is still pending.
async function transmit(owner: string, intent: Intent) {
  const { deviceId, revision, deadline } = intent;
  if (navigator.onLine === false) throw new Error("Offline");
  if (deadline && !intent.rejected) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error("Missing service worker");
    await requireTimerWorker(registration);
    const sub = await registration.pushManager.getSubscription();
    const keys = sub?.toJSON().keys;
    if (!currentReminder(owner, intent) || deadline.dueAt <= Date.now()) return;
    if (
      read(ownerKey) === null &&
      read(timerKey(owner)) === "background" &&
      read(timerKey(owner) + ".device")
    )
      rememberSubscriber(owner);
    if (read(ownerKey) !== owner || !sub || !keys?.auth || !keys.p256dh)
      throw new Error("Missing subscription");
    if (read(timerKey(owner)) !== "background") return;
    await checkSubscription(sub, owner);
    if (!currentReminder(owner, intent) || deadline.dueAt <= Date.now()) return;
    const uncertain = pushAttempted(owner, intent);
    // Until a hold succeeds the provider owns this cue, even while the
    // schedule response is in flight.
    if (!save(timerKey(owner) + ".attempt", String(revision)))
      throw new Error("Storage unavailable");
    try {
      await send(owner, {
        deviceId,
        revision,
        action: "schedule",
        ...deadline,
        endpoint: sub.endpoint,
        auth: keys.auth,
        p256dh: keys.p256dh,
      });
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        (error.status === 400 || error.status === 503) &&
        currentReminder(owner, intent)
      ) {
        if (uncertain) {
          // A rejected retry says nothing about the original request. A
          // higher revision withdraws either possible row without replay.
          if (error.status === 400) {
            replaceReminder(owner, undefined, intent.draft);
            await syncReminder(owner);
          }
          throw error;
        }
        save(timerKey(owner) + ".attempt", "");
        if (error.status === 400) {
          // A refused replacement leaves the older revision armed. Persist
          // a cancellation at the rejected revision so reconnect retries it.
          // Keep the deadline for local playback, even while hidden.
          const cancellation = { ...intent, rejected: true };
          if (save(timerKey(owner) + ".intent", JSON.stringify(cancellation))) {
            window.dispatchEvent(
              new CustomEvent(reconciled, { detail: owner }),
            );
            await transmit(owner, cancellation);
          }
        } else
          window.dispatchEvent(new CustomEvent(reconciled, { detail: owner }));
      }
      throw error;
    }
  } else {
    await send(owner, { deviceId, revision, action: "cancel" });
  }
  if (currentReminder(owner, intent)) {
    if (intent.withdrawing && Date.now() < intent.withdrawing.dueAt)
      save(timerKey(owner) + ".withdrawn", String(revision));
    save(timerKey(owner) + ".synced", String(revision));
    window.dispatchEvent(new CustomEvent(reconciled, { detail: owner }));
  }
}

// A cancellation acknowledged after expiry cannot prove that the dispatcher
// did not already claim the push. Do not add a second cue in that case.
export function awaitingWithdrawal(owner: string, deadline: Deadline) {
  const intent = latest(owner);
  return (
    intent?.withdrawing?.kind === deadline.kind &&
    intent.withdrawing.dueAt === deadline.dueAt &&
    read(timerKey(owner) + ".withdrawn") !== String(intent.revision)
  );
}

export function confirmed(owner: string, intent: Intent) {
  return read(timerKey(owner) + ".synced") === String(intent.revision);
}

export function syncReminder(owner: string, reconnect = false): Promise<void> {
  let intent = latest(owner);
  if (!intent || confirmed(owner, intent)) return Promise.resolve();
  if (intent.deadline && intent.deadline.dueAt <= Date.now())
    intent = replaceReminder(owner);
  if (!intent) return Promise.resolve();
  const id = owner + "." + intent.revision;
  const pending = sending.get(id);
  if (pending)
    return reconnect ? pending.catch(() => syncReminder(owner)) : pending;
  const request = transmit(owner, intent).finally(() => sending.delete(id));
  sending.set(id, request);
  return request;
}

let retiring: Promise<void> | undefined;
function retireSubscriber(owner: string, signedIn = true) {
  if (read(ownerKey) !== owner) return Promise.resolve();
  save(timerKey(owner), "off");
  try {
    replaceReminder(owner);
  } catch {
    /* Still revoke the browser subscription. */
  }
  const cancel = signedIn
    ? syncReminder(owner).catch(() => {})
    : Promise.resolve();
  const revoke = async () => {
    const registration = await navigator.serviceWorker?.getRegistration();
    const sub = await registration?.pushManager.getSubscription();
    if (sub && !(await sub.unsubscribe()))
      throw new Error("Subscription still active");
    if (read(ownerKey) === owner) save(ownerKey, "");
  };
  // An account change can happen after the old credentials have expired.
  // Unsubscribing invalidates that endpoint even if the PUT cannot run.
  // The next account only needs the browser endpoint to be retired.
  // A stalled request using old credentials must not block its opt-in.
  retiring = revoke().finally(() => {
    retiring = undefined;
  });
  return Promise.all([retiring, cancel]).then(() => {});
}

export async function prepareSubscriber(owner: string) {
  await retiring;
  const previous = read(ownerKey);
  if (previous && previous !== owner) await retireSubscriber(previous, false);
}

export async function signOutWithReminders(user: {
  id: string;
  signOut(): Promise<void>;
}) {
  if (read(ownerKey) === user.id) {
    // A network stall must not lock the user into the app.
    await Promise.race([
      retireSubscriber(user.id).catch(() => {}),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
    ]);
  }
  await user.signOut();
}

// Lives above the editor so a failed cancel still gets retried after the
// workout is saved, discarded or closed and the user navigates elsewhere.
export function bindReminderSession(owner?: string) {
  function reconcile() {
    const previous = read(ownerKey);
    if (previous && previous !== owner) {
      if (!retiring) void retireSubscriber(previous, false).catch(() => {});
    } else if (owner) {
      void syncReminder(owner, true).catch(() => {});
    }
  }
  function visible() {
    if (document.visibilityState === "visible") reconcile();
  }
  reconcile();
  window.addEventListener("online", reconcile);
  document.addEventListener("visibilitychange", visible);
  return () => {
    window.removeEventListener("online", reconcile);
    document.removeEventListener("visibilitychange", visible);
  };
}
