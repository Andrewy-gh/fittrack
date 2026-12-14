import { useEffect, useRef, useState } from "react";
import {
  getWorkoutTimer,
  putWorkoutTimer,
  type WorkouttimerCommand,
} from "@/client";
import type { WorkoutClock } from "../utils/timing";

type Mode = "off" | "sound" | "background";
type Deadline = { kind: "carry" | "rest"; dueAt: number };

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
}

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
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

type Device = { deviceId: string; revision: number };
function nextDevice(key: string): Device {
  const deviceId = read(key + ".device") ?? crypto.randomUUID();
  const revision = Math.max(Date.now(), Number(read(key + ".revision")) + 1);
  if (
    !save(key + ".device", deviceId) ||
    !save(key + ".revision", String(revision))
  )
    throw new Error("Storage unavailable");
  return { deviceId, revision };
}

const unavailable =
  "Background alerts unavailable. Keep FitTrack open for sound.";
const unsynced =
  "Couldn’t update the background alert. A previous reminder may still arrive.";

/** Alert controls shared between the workout overview and exercise screen. */
export type WorkoutAlerts = ReturnType<typeof useWorkoutAlerts>;

/** Follow the draft's deadline independently of the display repaint interval. */
export function useWorkoutAlerts(clock?: WorkoutClock, owner?: string) {
  const key = "fittrack.timer." + (owner ?? "demo");
  const [mode, setMode] = useState<Mode>(() => preference(key));
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [setup, setSetup] = useState<{
    registration: ServiceWorkerRegistration;
    publicKey: string;
  }>();
  const audio = useRef<AudioContext | undefined>(undefined);
  const active = useRef<Device | undefined>(undefined);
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
          .catch(() => setNotice("Tap Preview sound to enable audio."));
    } catch {
      setNotice("Sound unavailable in this browser.");
    }
  }
  useEffect(
    () => () => {
      void audio.current?.close();
      audio.current = undefined;
    },
    [],
  );
  async function loadSetup() {
    if (!supported || setup || pending) return;
    setPending(true);
    try {
      const [registration, { data }] = await Promise.all([
        navigator.serviceWorker.getRegistration(),
        getWorkoutTimer({
          headers: { "x-fittrack-expected-user": owner },
          throwOnError: true,
        }),
      ]);
      if (!registration?.active || !data.publicKey)
        throw new Error("Unavailable");
      setSetup({ registration, publicKey: data.publicKey });
    } catch {
      setNotice(
        "Background alerts need an updated, installed app and a connection.",
      );
    } finally {
      setPending(false);
    }
  }

  async function choose(next: Mode) {
    setNotice("");
    if (next !== "off") prepare(true);
    if (next === "background") {
      if (!setup) return;
      setPending(true);
      try {
        // Start subscription directly from the tap so iOS can show its consent UI.
        await setup.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: setup.publicKey,
        });
      } catch {
        setNotice(
          Notification.permission === "denied"
            ? "Allow notifications for FitTrack in Settings, then try again."
            : "Couldn’t enable background alerts. Open FitTrack from your Home Screen and try again.",
        );
        return;
      } finally {
        setPending(false);
      }
    }
    if (!save(key, next))
      setNotice("Couldn’t save alert preferences on this device.");
    setMode(next);
  }
  async function send(body: WorkouttimerCommand) {
    await putWorkoutTimer({
      body,
      headers: { "x-fittrack-expected-user": owner },
      throwOnError: true,
    });
  }

  function cancel() {
    const device = active.current;
    active.current = undefined;
    if (!device || read(key + ".revision") !== String(device.revision)) return;
    try {
      void send({ ...nextDevice(key), action: "cancel" }).catch(() =>
        setNotice(unsynced),
      );
    } catch {
      setNotice(unsynced);
    }
  }

  useEffect(() => {
    if (mode === "off" || !kind || dueAt == null || dueAt <= Date.now()) {
      cancel();
      return;
    }
    let disposed = false;
    let registered = false;
    let held = false;
    let played = false;
    let device: Device | undefined;
    let holdTimer: number | undefined;
    if (mode === "background" && supported) {
      try {
        device = nextDevice(key);
        active.current = device;
      } catch {
        setNotice(unavailable);
      }
    } else cancel();

    async function schedule(current: Device) {
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        const sub = await registration?.pushManager.getSubscription();
        const keys = sub?.toJSON().keys;
        if (disposed) return;
        if (!sub || !keys?.auth || !keys.p256dh)
          throw new Error("Missing subscription");
        await send({
          ...current,
          action: "schedule",
          kind,
          dueAt,
          endpoint: sub.endpoint,
          auth: keys.auth,
          p256dh: keys.p256dh,
        });
        registered = true;
        if (!disposed) setNotice("");
      } catch {
        if (!disposed) {
          setNotice(unsynced);
          cancel();
        }
      }
    }
    if (device) void schedule(device);
    if (device)
      holdTimer = window.setTimeout(
        () => {
          if (
            device &&
            registered &&
            document.visibilityState === "visible" &&
            audio.current?.state === "running"
          ) {
            void send({ ...device, action: "hold" })
              .then(() => {
                held = true;
              })
              .catch(() => {
                /* The server still owns this alert. */
              });
          }
        },
        Math.max(0, dueAt - Date.now() - 2000),
      );
    function expire() {
      if (
        disposed ||
        played ||
        !dueAt ||
        Date.now() < dueAt ||
        document.visibilityState !== "visible"
      )
        return;
      played = true;
      if (Date.now() - dueAt > 1000 || (registered && !held)) return;
      if (
        device &&
        registered &&
        read(key + ".revision") !== String(device.revision)
      )
        return;
      if (chime(audio.current)) cancel();
      else if (!registered)
        setNotice("Sound paused. Tap Preview sound to enable audio.");
    }
    const expiry = window.setTimeout(expire, Math.max(0, dueAt - Date.now()));
    document.addEventListener("visibilitychange", expire);
    return () => {
      disposed = true;
      window.clearTimeout(expiry);
      window.clearTimeout(holdTimer);
      document.removeEventListener("visibilitychange", expire);
    };
    // A view unmount can mean a locked or closed PWA. Only actual clock
    // transitions cancel the server deadline. Reopening reconciles the draft.
  }, [key, mode, kind, dueAt, supported]);

  return {
    mode,
    pending,
    notice,
    choose,
    prepare,
    cancel,
    loadSetup,
    supported,
    ready: !!setup,
    signedIn: !!owner,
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
