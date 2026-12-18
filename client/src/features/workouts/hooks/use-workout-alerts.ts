import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
} from "react";
import { getWorkoutTimer } from "@/client";
import type { WorkoutClock } from "../utils/timing";
import {
  type Deadline,
  awaitingWithdrawal,
  confirmed,
  checkSubscription,
  RenewSubscription,
  reminderForDraft,
  currentReminder,
  holdReminder,
  prepareSubscriber,
  requireTimerWorker,
  takeForeground,
  pushAttempted,
  read,
  reconciled,
  rememberSubscriber,
  replaceReminder,
  save,
  syncReminder,
  timerKey,
} from "../utils/workout-reminders";

type Mode = "off" | "sound" | "background";
/** Derive a wall-clock deadline from the local draft, excluding pauses. */
export function workoutDeadline(clock?: WorkoutClock): Deadline | undefined {
  if (!clock || clock.pausedAt != null) return;
  const p = clock.phase;
  if (p.type === "rest")
    return {
      kind: "rest",
      dueAt: Math.round(clock.origin + (p.end + p.target) * 1000),
    };
  if (p.type === "active" && p.effort.kind === "carry" && p.effort.carryTarget)
    return {
      kind: "carry",
      dueAt: Math.round(clock.origin + (p.start + p.effort.carryTarget) * 1000),
    };
  return undefined;
}

function preference(key: string): Mode {
  const mode = read(key);
  return mode === "background" || mode === "sound" ? mode : "off";
}

function chime(audio: AudioContext | undefined) {
  if (audio?.state !== "running") return false;
  try {
    for (const offset of [0, 0.27]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const at = audio.currentTime + offset;
      tone.frequency.value = offset ? 1046 : 784;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.22, at + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.24);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.25);
    }
    return true;
  } catch {
    return false;
  }
}

const unavailable =
  "Background alerts unavailable. Keep FitTrack open for sound.";
const unsynced =
  "Couldn’t update the background alert. A previous reminder may still arrive.";

/** Alert controls shared between the workout overview and exercise screen. */
export type WorkoutAlerts = ReturnType<typeof useWorkoutAlerts>;

// The signed-in session outlives route changes. Leave the active deadline
// here while the editor is closed, but drop it on account replacement.
type TrackedWorkout = {
  clock?: WorkoutClock;
  draft: string;
  isCurrent?: () => boolean;
};
export function useWorkoutAlertSession(owner?: string) {
  const [workout, follow] = useState<TrackedWorkout>({ draft: "manual" });
  const alerts = useWorkoutAlerts(
    workout.clock,
    owner,
    workout.draft,
    workout.isCurrent,
  );
  return { alerts, follow };
}
export const WorkoutAlertContext = createContext<ReturnType<
  typeof useWorkoutAlertSession
> | null>(null);

export function useEditorAlerts(
  clock: WorkoutClock | undefined,
  draft: string,
  isCurrent?: () => boolean,
) {
  const session = useContext(WorkoutAlertContext);
  const follow = session?.follow;
  // Have the worker and public key ready before the tap. Only the tap may
  // request notification permission, including on iOS.
  const mode = session?.alerts.mode;
  const loadSetup = session?.alerts.loadSetup;
  useEffect(() => {
    if (!loadSetup || mode === "background") return;
    void loadSetup();
    window.addEventListener("online", loadSetup);
    return () => window.removeEventListener("online", loadSetup);
  }, [loadSetup, mode]);
  useLayoutEffect(() => {
    follow?.((current) => {
      // Looking at an untimed draft must not detach a live cue elsewhere.
      const now = Date.now();
      if (
        current.draft !== draft &&
        (workoutDeadline(clock)?.dueAt ?? 0) <= now &&
        (workoutDeadline(current.clock)?.dueAt ?? 0) > now &&
        current.isCurrent?.() !== false
      )
        return current;
      return { clock, draft, isCurrent };
    });
  }, [clock, draft, follow, isCurrent]);
  if (!session) return;
  return {
    ...session.alerts,
    cancel() {
      session.alerts.cancel(true, draft);
      session.follow((current) =>
        current.draft === draft ? { draft } : current,
      );
    },
  };
}

/** Follow the draft's deadline independently of the display repaint interval. */
export function useWorkoutAlerts(
  clock?: WorkoutClock,
  owner?: string,
  draft = "manual",
  isCurrent?: () => boolean,
) {
  const key = timerKey(owner);
  const soundKey = key + ".playing." + draft;
  const [mode, setMode] = useState<Mode>(() => preference(key));
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [setup, setSetup] = useState<{
    registration: ServiceWorkerRegistration;
    publicKey: string;
  }>();
  const preparing = useRef(false);
  const mounted = useRef(false);
  const audio = useRef<AudioContext | undefined>(undefined);
  const previous = useRef<(Deadline & { draft: string }) | undefined>(
    undefined,
  );
  const deadline = workoutDeadline(clock);
  const kind = deadline?.kind;
  const dueAt = deadline?.dueAt;
  const supported =
    !!owner &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  function prepare(force = false) {
    if (!force && mode === "off") return;
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state !== "running")
        void audio.current
          .resume()
          .catch(() =>
            setNotice("Tap Preview sound in Today's Training to enable audio."),
          );
    } catch {
      setNotice("Sound unavailable in this browser.");
    }
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void audio.current?.close();
      audio.current = undefined;
    };
  }, []);
  useEffect(() => {
    function update(event: StorageEvent) {
      if (event.key === key) setMode(preference(key));
    }
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [key]);
  function renew() {
    save(key, "sound");
    setMode("sound");
    setNotice("Notifications need renewing. Turn timer alerts off and on.");
  }
  const loadSetup = useCallback(async () => {
    if (!owner || !supported || setup || preparing.current) return;
    // Only the permission prompt blocks another tap. Even on a slow network
    // the user can immediately opt in to the local chime.
    preparing.current = true;
    try {
      await prepareSubscriber(owner);
      const [registration, { data }] = await Promise.all([
        navigator.serviceWorker.getRegistration(),
        getWorkoutTimer({
          headers: { "x-fittrack-expected-user": owner },
          signal: AbortSignal.timeout(5000),
          throwOnError: true,
        }),
      ]);
      if (!registration?.active || !data.publicKey)
        throw new Error("Unavailable");
      await requireTimerWorker(registration);
      const sub = await registration.pushManager.getSubscription();
      if (sub)
        try {
          await checkSubscription(sub, owner, data.publicKey);
        } catch (error) {
          if (!(error instanceof RenewSubscription)) throw error;
          // A stale key was retired. Keep alerts off until an explicit tap.
        }
      setSetup({ registration, publicKey: data.publicKey });
    } catch {
      // The next tap can still enable local audio without a working push service.
      setSetup(undefined);
    } finally {
      preparing.current = false;
    }
  }, [owner, supported, setup]);

  function applyMode(next: Mode) {
    if (!save(key, next))
      setNotice("Couldn’t save alert preferences on this device.");
    if (next !== "background" && owner) {
      try {
        replaceReminder(owner);
        void syncReminder(owner).catch(() => setNotice(unsynced));
      } catch {
        setNotice(unsynced);
      }
    }
    setMode(next);
  }

  async function choose(next: Mode) {
    setNotice("");
    if (next !== "off") prepare(true);
    if (next !== "background" || !setup || !owner) {
      applyMode(next === "background" ? "sound" : next);
      return;
    }

    // The browser may leave consent open past the deadline. Arm local audio
    // now and start subscribe in the same tap, before any await.
    applyMode("sound");
    setPending(true);
    try {
      await setup.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: setup.publicKey,
      });
      if (!mounted.current || preference(key) !== "sound") return;
      rememberSubscriber(owner);
      applyMode("background");
    } catch (error) {
      // Denial does not invalidate the prepared key. Keep it for a quick retry.
      if (error instanceof DOMException && error.name === "InvalidStateError")
        setSetup(undefined);
    } finally {
      setPending(false);
    }
  }

  function cancel(clearSound = true, targetDraft = draft) {
    if (clearSound) save(key + ".playing." + targetDraft, "");
    if (!owner) return;
    try {
      // Explicit changes cancel the latest device deadline even when another
      // tab has since reopened and registered the same draft.
      replaceReminder(owner, undefined, targetDraft);
      void syncReminder(owner).catch(() => setNotice(unsynced));
    } catch {
      setNotice(unsynced);
    }
  }

  useEffect(() => {
    if (read(key) != null && preference(key) !== mode) {
      setMode(preference(key));
      return;
    }
    // Preference events can wake a stale tab after a reset or discard.
    if (isCurrent?.() === false) return;
    const last =
      previous.current?.draft === draft ? previous.current : undefined;
    previous.current =
      kind && dueAt != null ? { kind, dueAt, draft } : undefined;
    const now = Date.now();
    if (mode === "off" || !kind || dueAt == null || dueAt <= now) {
      if (
        mode !== "off" &&
        kind != null &&
        last?.kind === kind &&
        last.dueAt > now &&
        dueAt != null &&
        dueAt <= now &&
        document.visibilityState === "visible"
      ) {
        const armed = owner && reminderForDraft(owner, draft);
        // An in-flight schedule may not exist in Postgres yet. Supersede it
        // with a higher revision before playing the shortened cue.
        if (
          owner &&
          armed &&
          pushAttempted(owner, armed) &&
          !confirmed(owner, armed)
        ) {
          try {
            replaceReminder(owner, undefined, draft);
          } catch {
            setNotice(unsynced);
            return;
          }
        }
        if (owner && awaitingWithdrawal(owner, last)) {
          // The shortened target has already passed. Wait for the outstanding
          // withdrawal, but never replay a late cue or one superseded by an edit.
          let active = true;
          const token = last.kind + "." + last.dueAt;
          void syncReminder(owner)
            .then(() => {
              if (
                active &&
                Date.now() - now <= 1000 &&
                preference(key) !== "off" &&
                isCurrent?.() !== false &&
                document.visibilityState === "visible" &&
                read(soundKey) === token &&
                !awaitingWithdrawal(owner, last) &&
                !reminderForDraft(owner, draft)
              ) {
                save(soundKey, "");
                chime(audio.current);
              }
            })
            .catch(() => setNotice(unsynced));
          return () => {
            active = false;
          };
        }
        if (owner && armed && pushAttempted(owner, armed)) {
          save(soundKey, "");
          void takeForeground(owner, armed).then((won) => {
            if (!currentReminder(owner, armed)) return;
            if (
              won &&
              isCurrent?.() !== false &&
              preference(key) !== "off" &&
              document.visibilityState === "visible"
            )
              chime(audio.current);
            if (!won) cancel();
          });
          return;
        }
        chime(audio.current);
      }
      if (last || clock) cancel();
      return;
    }

    // Tabs showing the same deadline share a cue. The visible one consumes it.
    const soundToken = kind + "." + dueAt;
    const shared = save(soundKey, soundToken);
    let disposed = false;
    let held = false;
    let requesting = false;
    let played = false;
    let intent: ReturnType<typeof replaceReminder>;
    const soundPrompt =
      "Tap Preview sound in Today's Training to enable audio.";
    if (!audio.current || audio.current.state !== "running") {
      setNotice(soundPrompt);
    }
    function unlock() {
      prepare(true);
      if (audio.current?.state === "running")
        setNotice((value) => (value === soundPrompt ? "" : value));
    }
    function hold() {
      if (
        disposed ||
        !owner ||
        !intent ||
        held ||
        requesting ||
        !dueAt ||
        dueAt - Date.now() > 2000 ||
        dueAt <= Date.now() ||
        document.visibilityState !== "visible" ||
        audio.current?.state !== "running" ||
        !pushAttempted(owner, intent) ||
        !confirmed(owner, intent)
      )
        return;
      requesting = true;
      void holdReminder(owner, intent)
        .then((ok) => {
          held = ok;
        })
        .catch(() => {
          /* The server still owns this alert. */
        })
        .finally(() => {
          requesting = false;
        });
    }
    function synced(event: Event) {
      if (!(event instanceof CustomEvent) || event.detail !== owner) return;
      setNotice((value) => (value === unsynced ? "" : value));
      expire();
    }
    window.addEventListener(reconciled, synced);
    if (mode === "background" && supported && owner) {
      try {
        intent = replaceReminder(owner, { kind, dueAt }, draft);
        void syncReminder(owner)
          .then(hold)
          .catch((error) => {
            if (!disposed && intent && currentReminder(owner, intent)) {
              if (error instanceof RenewSubscription) {
                setSetup(undefined);
                renew();
              } else setNotice(unsynced);
            }
          });
      } catch {
        setNotice(unavailable);
      }
    } else cancel(false);

    const holdTimer = window.setTimeout(hold, Math.max(0, dueAt - now - 2000));
    function expire() {
      if (
        disposed ||
        played ||
        !dueAt ||
        document.visibilityState !== "visible"
      )
        return;
      if (Date.now() < dueAt) {
        hold();
        return;
      }
      if (
        isCurrent?.() === false ||
        Date.now() - dueAt > 1000 ||
        (owner && kind && awaitingWithdrawal(owner, { kind, dueAt })) ||
        (read(key) != null && preference(key) !== mode) ||
        (shared && read(soundKey) !== soundToken)
      )
        return;
      if (
        owner &&
        intent &&
        (!currentReminder(owner, intent) ||
          (pushAttempted(owner, intent) && !held))
      )
        return;
      played = true;
      if (owner && intent && held) {
        // Only chime after winning the same row the dispatcher would claim.
        // A lost response is ambiguous, so never send a second cue.
        if (audio.current?.state !== "running") return;
        void takeForeground(owner, intent).then((won) => {
          if (
            won &&
            !disposed &&
            isCurrent?.() !== false &&
            document.visibilityState === "visible" &&
            (!shared || read(soundKey) === soundToken) &&
            Date.now() - dueAt <= 1500
          )
            chime(audio.current);
        });
      } else if (chime(audio.current)) {
        if (shared) save(soundKey, "");
        if (intent) cancel();
      } else setNotice(soundPrompt);
    }
    const expiry = window.setTimeout(expire, Math.max(0, dueAt - Date.now()));
    document.addEventListener("visibilitychange", expire);
    document.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("keydown", unlock, { once: true });
    return () => {
      disposed = true;
      window.clearTimeout(expiry);
      window.clearTimeout(holdTimer);
      window.removeEventListener(reconciled, synced);
      document.removeEventListener("visibilitychange", expire);
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
    // Closing a view or locking the phone must leave the server deadline armed.
  }, [key, draft, mode, kind, dueAt, supported, isCurrent]);

  const soundOnly =
    (mode === "sound" && !pending) || (mode === "background" && !supported);
  const fallback = !owner
    ? "In-app sound only. Sign in for notifications."
    : !supported
      ? "In-app sound only. On iPhone, open FitTrack from the Home Screen."
      : Notification.permission === "denied"
        ? "In-app sound only. Allow notifications in Settings, then toggle alerts off and on."
        : setup
          ? "In-app sound only. Turn alerts off and on to retry notifications."
          : "In-app sound only. Notifications aren't ready.";

  return {
    mode,
    pending,
    notice: notice || (soundOnly ? fallback : ""),
    toggle() {
      return choose(mode === "off" ? "background" : "off");
    },
    choose,
    prepare,
    cancel,
    loadSetup,
    ready: !!setup,
    preview() {
      prepare(true);
      const ctx = audio.current;
      if (ctx)
        void ctx
          .resume()
          .then(() => {
            if (chime(ctx)) setNotice("");
          })
          .catch(() => setNotice("Couldn’t play sound."));
    },
  };
}
