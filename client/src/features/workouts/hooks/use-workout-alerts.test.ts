import { createElement } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  bindReminderSession,
  signOutWithReminders,
  prepareSubscriber,
} from "../utils/workout-reminders";
import { client } from "@/client/client.gen";
import type { WorkoutClock } from "../utils/timing";
import { pauseOrResume } from "../utils/timing";
import {
  useWorkoutAlerts,
  workoutDeadline,
  useEditorAlerts,
  useWorkoutAlertSession,
  WorkoutAlertContext,
} from "./use-workout-alerts";

const config = client.getConfig();
const rest: WorkoutClock = {
  origin: 100000,
  phase: {
    type: "rest",
    target: 90,
    end: 10,
    name: "Example",
    index: 0,
    exerciseIndex: 0,
  },
};
let played = 0;
let boundKey: ArrayBuffer | undefined;
let hidden = false;
const commands: Record<string, unknown>[] = [];
const unsubscribe = vi.fn(async () => true);
let response: (() => Promise<Response>) | undefined;
const registration = {
  active: {
    postMessage: (_message: string, ports: MessagePort[]) =>
      ports[0]?.postMessage("ready"),
  },
  pushManager: {
    subscribe: async () => ({}),
    getSubscription: async () => ({
      unsubscribe,
      options: { applicationServerKey: boundKey },
      endpoint: "https://web.push.apple.com/fixture",
      toJSON: () => ({ keys: { auth: "fake", p256dh: "fake" } }),
    }),
  },
};
class TestAudio {
  state = "running";
  currentTime = 0;
  close() {}
  createOscillator() {
    return {
      frequency: { value: 0 },
      connect: () => ({ connect: () => {} }),
      start: () => {
        played++;
      },
      stop: () => {},
    };
  }
  createGain() {
    return {
      gain: {
        setValueAtTime: () => {},
        linearRampToValueAtTime: () => {},
        exponentialRampToValueAtTime: () => {},
      },
    };
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(110000);
  played = 0;
  hidden = false;
  commands.length = 0;
  response = undefined;
  unsubscribe.mockClear();
  boundKey = undefined;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  vi.stubGlobal("AudioContext", TestAudio);
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = { close() {}, onmessage: (_event: { data: string }) => {} };
      port2 = { postMessage: (data: string) => this.port1.onmessage({ data }) };
    },
  );
  vi.stubGlobal("Notification", { permission: "granted" });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("navigator", {
    serviceWorker: { getRegistration: async () => registration },
  });
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (request) => {
      if (!(request instanceof Request)) throw new Error("Expected a request");
      if (request.method === "GET")
        return Response.json({ publicKey: "fixture" });
      commands.push(await request.json());
      if (response) return response();
      return new Response(null, { status: 204 });
    },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  client.setConfig(config);
});

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function enabled() {
  const view = renderHook(
    (clock: WorkoutClock) => useWorkoutAlerts(clock, "fixture"),
    { initialProps: rest },
  );
  expect(view.result.current.mode).toBe("off");
  await act(() => view.result.current.loadSetup());
  await act(() => view.result.current.choose("background"));
  await tick(0);
  expect(commands[0]).toMatchObject({
    kind: "rest",
    action: "schedule",
    dueAt: 200000,
  });
  return view;
}

it("lets the bell re-enable local sound before notification setup finishes", async () => {
  localStorage.setItem("fittrack.timer.fixture", "sound");
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await tick(89000);
  await act(() => view.result.current.toggle());
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  client.setConfig({ fetch: () => promise });
  let loading: Promise<void> | undefined;
  await act(async () => {
    loading = view.result.current.loadSetup();
  });
  expect(view.result.current.pending).toBe(false);
  await act(() => view.result.current.toggle());
  expect(view.result.current.mode).toBe("sound");
  await tick(1000);
  expect(played).toBe(2);
  await act(async () => {
    resolve(Response.json({ publicKey: "fixture" }));
    await loading;
  });
  expect(view.result.current.mode).toBe("sound");
  expect(commands).toEqual([]);
});

it("chimes locally if notification consent is still open at the deadline", async () => {
  let grant!: () => void;
  const permission = new Promise<void>((done) => {
    grant = done;
  });
  vi.spyOn(registration.pushManager, "subscribe").mockImplementationOnce(
    async () => {
      await permission;
      return {};
    },
  );
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await act(() => view.result.current.loadSetup());
  let enabling: Promise<void> | undefined;
  await act(async () => {
    enabling = view.result.current.toggle();
  });
  expect(view.result.current.pending).toBe(true);
  await tick(90000);
  expect(played).toBe(2);
  await act(async () => {
    grant();
    await enabling;
  });
  expect(view.result.current.mode).toBe("background");
  expect(commands).toEqual([]);
  expect(played).toBe(2);
});

it("prepares silently, falls back to sound on denial and retries only on a new tap", async () => {
  const subscribe = vi
    .spyOn(registration.pushManager, "subscribe")
    .mockRejectedValueOnce(new Error("Denied"));
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await act(() => view.result.current.loadSetup());
  expect(subscribe).not.toHaveBeenCalled();
  expect(view.result.current.mode).toBe("off");
  await act(() => view.result.current.toggle());
  expect(view.result.current.mode).toBe("sound");
  expect(view.result.current.notice).toContain("In-app sound only");
  expect(commands).toEqual([]);
  await act(() => view.result.current.toggle());
  expect(view.result.current.mode).toBe("off");
  expect(view.result.current.notice).toBe("");
  expect(subscribe).toHaveBeenCalledTimes(1);
  await act(() => view.result.current.toggle());
  await tick(0);
  expect(view.result.current.mode).toBe("background");
  expect(view.result.current.notice).toBe("");
  expect(commands.map((c) => c.action)).toEqual(["schedule"]);
  await act(() => view.result.current.toggle());
  await tick(90000);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "cancel"]);
  expect(played).toBe(0);
});

it("keeps a saved sound-only preference local until toggled off and back on", async () => {
  localStorage.setItem("fittrack.timer.fixture", "sound");
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  expect(view.result.current.mode).toBe("sound");
  expect(view.result.current.notice).toContain("Preview sound");
  await act(() => {
    document.dispatchEvent(new Event("pointerdown"));
  });
  expect(view.result.current.notice).toContain("In-app sound only");
  await tick(90000);
  expect(played).toBe(2);
  expect(commands).toEqual([]);
});

it("keeps the backup until the local chime starts", async () => {
  await enabled();
  await tick(88000);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "hold"]);
  await tick(2000);
  expect(played).toBe(2);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "hold", "cancel"]);
  expect(commands[2]?.revision).toBe(commands[0]?.revision);
  expect(commands[2]?.dueAt).toBe(200000);
});
it("leaves the backup armed when the phone locks at 89 seconds and never replays an old cue", async () => {
  const view = await enabled();
  await tick(89000);
  hidden = true;
  await tick(6000);
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  view.unmount();
  expect(commands.map((c) => c.action)).toEqual(["schedule", "hold"]);
  expect(played).toBe(0);
});
it("replaces a deadline, cancels on pause and early start, and includes a carry lead-in", async () => {
  const view = await enabled();
  if (rest.phase.type !== "rest") throw new Error();
  const longer = { ...rest, phase: { ...rest.phase, target: 105 } };
  view.rerender(longer);
  await tick(100);
  const paused = pauseOrResume(longer, Date.now());
  view.rerender(paused);
  await tick(30000);
  view.rerender(pauseOrResume(paused, Date.now()));
  await tick(100);
  view.rerender({
    ...rest,
    phase: {
      type: "active",
      start: 15,
      effort: { kind: "lift", reps: 1, warmup: false },
      index: 1,
      exerciseIndex: 0,
      name: "Example",
      target: 90,
    },
  });
  await tick(0);
  expect(commands.map((c) => [c.action, c.dueAt])).toEqual([
    ["schedule", 200000],
    ["schedule", 215000],
    ["cancel", undefined],
    ["schedule", 245000],
    ["cancel", undefined],
  ]);
  expect(
    workoutDeadline({
      ...rest,
      phase: {
        type: "active",
        start: 15,
        effort: { kind: "carry", carryTarget: 60, reps: 0, warmup: false },
        index: 1,
        exerciseIndex: 0,
        name: "Example",
        target: 90,
      },
    }),
  ).toEqual({ kind: "carry", dueAt: 175000 });
});
it("never arms a background notification in sound-only mode", async () => {
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await act(() => view.result.current.choose("sound"));
  await tick(90000);
  expect(played).toBe(2);
  expect(commands).toEqual([]);
});

it("cancels the latest reminder from either tab and silences the other editor", async () => {
  const first = await enabled();
  const second = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await tick(0);
  await act(() => second.result.current.prepare());
  first.rerender(pauseOrResume(rest, Date.now()));
  await tick(90000);
  expect(commands.map((c) => c.action)).toEqual([
    "schedule",
    "schedule",
    "cancel",
  ]);
  expect(commands[2]?.revision).toBeGreaterThan(Number(commands[1]?.revision));
  expect(played).toBe(0);
});

it("retires the previous subscription on account replacement", async () => {
  const view = await enabled();
  view.unmount();
  const release = bindReminderSession("someone-else");
  await prepareSubscriber("someone-else");
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(localStorage.getItem("fittrack.timer.fixture")).toBe("off");
  expect(commands.map((c) => c.action)).toEqual(["schedule"]);
  release();
});

it("cancels before sign out and revokes the shared installation", async () => {
  const view = await enabled();
  view.unmount();
  const signOut = vi.fn(async () => {
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(commands.at(-1)?.action).toBe("cancel");
  });
  await signOutWithReminders({ id: "fixture", signOut });
  expect(signOut).toHaveBeenCalledOnce();
});

it("sends only the latest offline edit on reconnect and retries a failed cancel after unmount", async () => {
  const release = bindReminderSession("fixture");
  const view = await enabled();
  if (rest.phase.type !== "rest") throw new Error();
  response = async () => {
    throw new TypeError("network down");
  };
  for (const target of [105, 120]) {
    view.rerender({ ...rest, phase: { ...rest.phase, target } });
    await tick(1);
  }
  response = undefined;
  window.dispatchEvent(new Event("online"));
  await tick(1);
  expect(
    commands.filter((c) => c.action === "schedule").map((c) => c.dueAt),
  ).toEqual([200000, 215000, 230000, 230000]);
  expect(commands[2]?.revision).toBe(commands[3]?.revision);
  response = async () => {
    throw new TypeError("network down");
  };
  await act(() => view.result.current.choose("off"));
  await tick(1);
  view.unmount();
  response = undefined;
  window.dispatchEvent(new Event("online"));
  await tick(1);
  expect(commands.slice(-2).map((c) => c.action)).toEqual(["cancel", "cancel"]);
  expect(commands[4]?.revision).toBe(commands[5]?.revision);
  release();
});

it("leaves playback to the push when a schedule acknowledgement is late", async () => {
  let resolve!: (r: Response) => void;
  response = () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  await enabled();
  await tick(90000);
  expect(played).toBe(0);
  resolve(new Response(null, { status: 204 }));
  await tick(1);
  expect(commands.map((c) => c.action)).toEqual(["schedule"]);
});

it("requests a hold as soon as a one-second target is confirmed", async () => {
  const view = await enabled();
  if (rest.phase.type !== "rest") throw new Error();
  let resolve!: (r: Response) => void;
  response = () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  view.rerender({ ...rest, phase: { ...rest.phase, target: 1 } });
  await tick(150);
  response = undefined;
  resolve(new Response(null, { status: 204 }));
  await tick(850);
  expect(commands.map((c) => c.action)).toEqual([
    "schedule",
    "schedule",
    "hold",
    "cancel",
  ]);
  expect(played).toBe(2);
});

it("chimes once when subtracting 15s crosses zero, never on reopening overdue", async () => {
  const view = await enabled();
  if (rest.phase.type !== "rest") throw new Error();
  await tick(80000);
  const overdue = { ...rest, phase: { ...rest.phase, target: 75 } };
  view.rerender(overdue);
  await tick(0);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "cancel"]);
  expect(played).toBe(2);
  view.unmount();
  renderHook(() => useWorkoutAlerts(overdue, "fixture"));
  await tick(15000);
  expect(played).toBe(2);
});

it("leaves the push as the only cue if the foreground claim fails", async () => {
  await enabled();
  await tick(88000);
  response = async () => {
    throw new TypeError("lost handoff");
  };
  await tick(2000);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "hold", "cancel"]);
  expect(played).toBe(0);
});

it("retries when connectivity returns during an in-flight cancellation", async () => {
  const release = bindReminderSession("fixture");
  const view = await enabled();
  let reject!: (err: Error) => void;
  response = () =>
    new Promise<Response>((_, fail) => {
      reject = fail;
    });
  view.rerender(pauseOrResume(rest, Date.now()));
  await tick(1);
  window.dispatchEvent(new Event("online"));
  response = undefined;
  reject(new Error("disconnected"));
  await tick(1);
  expect(commands.map((c) => c.action)).toEqual([
    "schedule",
    "cancel",
    "cancel",
  ]);
  release();
});

it("does not cancel the manual timer when a Luna draft opens", async () => {
  const view = await enabled();
  view.unmount();
  const luna = renderHook(() =>
    useWorkoutAlerts(undefined, "fixture", "luna:1:1"),
  );
  await act(() => luna.result.current.cancel());
  await tick(1);
  expect(commands.map((c) => c.action)).toEqual(["schedule"]);
});

it("silences sound-only playback in the other editor on pause", async () => {
  localStorage.setItem("fittrack.timer.fixture", "sound");
  const first = renderHook(
    (clock: WorkoutClock) => useWorkoutAlerts(clock, "fixture"),
    { initialProps: rest },
  );
  renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await act(() => {
    document.dispatchEvent(new Event("pointerdown"));
  });
  first.rerender(pauseOrResume(rest, Date.now()));
  await tick(90000);
  expect(played).toBe(0);
});

it.each([400, 503])(
  "keeps local sound after a definitive %s schedule rejection",
  async (status) => {
    response = async () => {
      throw { status };
    };
    await enabled();
    response = undefined;
    await tick(90000);
    expect(played).toBe(2);
  },
);

it("does not enable push until the active worker acknowledges support", async () => {
  vi.spyOn(registration.active, "postMessage").mockImplementation(() => {});
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await act(async () => {
    const setup = view.result.current.loadSetup();
    await vi.advanceTimersByTimeAsync(2000);
    await setup;
  });
  expect(view.result.current.ready).toBe(false);
});

it("chimes when editing a live carry target through zero", async () => {
  localStorage.setItem("fittrack.timer.fixture", "sound");
  const clock = (target: number): WorkoutClock => ({
    ...rest,
    phase: {
      type: "active",
      start: 10,
      effort: { kind: "carry", carryTarget: target, reps: 0, warmup: false },
      index: 1,
      exerciseIndex: 0,
      name: "Example",
      target: 90,
    },
  });
  const view = renderHook(
    (value: WorkoutClock) => useWorkoutAlerts(value, "fixture"),
    { initialProps: clock(60) },
  );
  await act(() => {
    document.dispatchEvent(new Event("pointerdown"));
  });
  await tick(30000);
  view.rerender(clock(25));
  expect(played).toBe(2);
});

it("lets the visible editor play the shared local cue once", async () => {
  localStorage.setItem("fittrack.timer.fixture", "sound");
  renderHook(() => useWorkoutAlerts(rest, "fixture"));
  await act(() => {
    document.dispatchEvent(new Event("pointerdown"));
  });
  const second = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  second.unmount();
  await tick(90000);
  expect(played).toBe(2);
});

it("turning alerts off in a different draft cancels the device alarm", async () => {
  await enabled();
  const copy = renderHook(() =>
    useWorkoutAlerts(undefined, "fixture", "copy:test"),
  );
  await act(() => copy.result.current.choose("off"));
  await tick(90000);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "cancel"]);
  expect(played).toBe(0);
});

it("clearing a manual draft preserves a running assistant copy", async () => {
  const copy = renderHook(() => useWorkoutAlerts(rest, "fixture", "copy:test"));
  await act(() => copy.result.current.loadSetup());
  await act(() => copy.result.current.choose("background"));
  await tick(0);
  const plain = renderHook(() => useWorkoutAlerts(undefined, "fixture"));
  await act(() => plain.result.current.cancel());
  expect(commands.map((c) => c.action)).toEqual(["schedule"]);
});

it("retains uncertainty if a lost response is followed by a 503", async () => {
  const unbind = bindReminderSession("fixture");
  response = async () => {
    throw new Error("lost");
  };
  await enabled();
  response = async () => {
    throw { status: 503 };
  };
  window.dispatchEvent(new Event("online"));
  await tick(90000);
  expect(played).toBe(0);
  expect(commands).toHaveLength(2);
  unbind();
});

it("asks to renew a push subscription bound to an old key", async () => {
  const view = await enabled();
  boundKey = new Uint8Array([42]).buffer;
  if (rest.phase.type !== "rest") throw new Error();
  view.rerender({ ...rest, phase: { ...rest.phase, target: 105 } });
  await tick(20);
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(view.result.current.mode).toBe("sound");
  expect(view.result.current.notice).toContain("renewing");
});

it("prompts for sound before a reopened deadline and unlocks on the next gesture", async () => {
  localStorage.setItem("fittrack.timer.fixture", "sound");
  const view = renderHook(() => useWorkoutAlerts(rest, "fixture"));
  expect(view.result.current.notice).toContain("Preview sound");
  await act(() => {
    document.dispatchEvent(new Event("pointerdown"));
  });
  await tick(90000);
  expect(played).toBe(2);
});

it("does not double a pending push when switching to sound on a slow connection", async () => {
  const view = await enabled();
  let resolve!: (response: Response) => void;
  response = () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  await act(() => view.result.current.choose("sound"));
  await tick(90000);
  const cues = played;
  resolve(new Response(null, { status: 204 }));
  await tick(1);
  expect(cues).toBe(0);
});
it("plays local sound after withdrawing a push before expiry", async () => {
  const view = await enabled();
  await act(() => view.result.current.choose("sound"));
  await tick(90000);
  expect(played).toBe(2);
});
it("allows a new account to opt in after revocation even if cancellation stalls", async () => {
  const view = await enabled();
  view.unmount();
  let resolve!: (response: Response) => void;
  response = () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  const signedOut = signOutWithReminders({
    id: "fixture",
    signOut: async () => {},
  });
  await tick(1600);
  await signedOut;
  expect(unsubscribe).toHaveBeenCalledOnce();
  const prepared = vi.fn();
  const preparing = prepareSubscriber("other").then(prepared);
  await tick(1);
  const ready = prepared.mock.calls.length;
  resolve(new Response(null, { status: 204 }));
  await preparing;
  expect(ready).toBe(1);
});

it.each([true, false])(
  "keeps a cue across routes only in the same session (same user %s)",
  async (sameUser) => {
    function Editor() {
      useEditorAlerts(rest, "manual");
      return null;
    }
    function Session({ editing }: { editing: boolean }) {
      const value = useWorkoutAlertSession("fixture");
      return createElement(
        WorkoutAlertContext.Provider,
        { value },
        editing ? createElement(Editor) : null,
      );
    }
    localStorage.setItem("fittrack.timer.fixture", "sound");
    const view = render(createElement(Session, { editing: true }));
    await act(() => {
      document.dispatchEvent(new Event("pointerdown"));
    });
    if (sameUser) view.rerender(createElement(Session, { editing: false }));
    else view.unmount();
    await tick(90000);
    expect(played).toBe(sameUser ? 2 : 0);
  },
);

it("withdraws the older push after a rejected replacement even while hidden", async () => {
  const view = await enabled();
  if (rest.phase.type !== "rest") throw new Error();
  response = async () => {
    response = undefined;
    throw { status: 400 };
  };
  hidden = true;
  view.rerender({ ...rest, phase: { ...rest.phase, target: 75 } });
  await tick(90000);
  expect(commands.map((c) => c.action)).toEqual([
    "schedule",
    "schedule",
    "cancel",
  ]);
  expect(Number(commands[2]?.revision)).toBeGreaterThan(
    Number(commands[0]?.revision),
  );
  expect(played).toBe(0);
});
it("reconciles a shortened cue after timely withdrawal", async () => {
  const view = await enabled();
  await tick(80000);
  let resolve!: (r: Response) => void;
  response = () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  await act(() => view.result.current.choose("sound"));
  await tick(1);
  if (rest.phase.type !== "rest") throw new Error();
  view.rerender({ ...rest, phase: { ...rest.phase, target: 75 } });
  await tick(50);
  expect(played).toBe(0);
  resolve(new Response(null, { status: 204 }));
  await tick(15000);
  expect(played).toBe(2);
});
it.each(["retire", "open another", "open expired"])(
  "handles a session draft change: %s",
  async (operation) => {
    let controls: ReturnType<typeof useEditorAlerts>;
    const expired = { ...rest, origin: 0 };
    function Editor({ draft }: { draft: string }) {
      controls = useEditorAlerts(
        draft === "copy:1"
          ? rest
          : operation === "open expired"
            ? expired
            : undefined,
        draft,
      );
      return null;
    }
    function Session({ draft }: { draft?: string }) {
      const value = useWorkoutAlertSession("fixture");
      return createElement(
        WorkoutAlertContext.Provider,
        { value },
        draft ? createElement(Editor, { draft }) : null,
      );
    }
    const key = "fittrack.timer.fixture";
    localStorage.setItem(key, "sound");
    const view = render(createElement(Session, { draft: "copy:1" }));
    await act(() => {
      document.dispatchEvent(new Event("pointerdown"));
    });
    if (operation === "retire") {
      await act(() => controls?.cancel());
      view.rerender(createElement(Session, {}));
      localStorage.setItem("fittrack.timer.subscriber", "fixture");
      localStorage.setItem(key, "background");
      await act(() => {
        window.dispatchEvent(new StorageEvent("storage", { key }));
      });
    } else {
      view.rerender(createElement(Session, { draft: "luna:2" }));
      await act(() => controls?.cancel());
    }
    await tick(90000);
    expect(commands).toEqual([]);
    expect(played).toBe(operation === "retire" ? 0 : 2);
  },
);

it("recovers local audio for a rejection just after zero", async () => {
  let reject!: (e: unknown) => void;
  response = () =>
    new Promise((_, fail) => {
      reject = fail;
    });
  await enabled();
  await tick(90100);
  expect(played).toBe(0);
  response = undefined;
  reject({ status: 400 });
  await tick(100);
  expect(played).toBe(2);
});
it("cannot rearm a reset timer when another tab changes preferences", async () => {
  let current = true;
  const key = "fittrack.timer.fixture";
  localStorage.setItem(key, "sound");
  localStorage.setItem("fittrack.timer.subscriber", "fixture");
  const isCurrent = () => current;
  renderHook(() => useWorkoutAlerts(rest, "fixture", "manual", isCurrent));
  current = false;
  localStorage.setItem(key, "background");
  await act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  await tick(100);
  expect(commands).toEqual([]);
});
it("withdraws an in-flight schedule on shortening before its write", async () => {
  let resolve!: (r: Response) => void;
  response = () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  const view = await enabled();
  await tick(80000);
  response = async () => {
    if (commands.at(-1)?.dueAt) throw { status: 409 };
    return new Response(null, { status: 204 });
  };
  if (rest.phase.type !== "rest") throw new Error();
  view.rerender({ ...rest, phase: { ...rest.phase, target: 75 } });
  await tick(50);
  resolve(new Response(null, { status: 204 }));
  await tick(12000);
  expect(commands.at(-1)?.action).toBe("cancel");
  expect(Number(commands.at(-1)?.revision)).toBeGreaterThan(
    Number(commands[0]?.revision),
  );
  expect(played).toBe(2);
});
it("withdraws the previous push after an ambiguous edit then a refused retry", async () => {
  const release = bindReminderSession("fixture");
  const view = await enabled();
  if (rest.phase.type !== "rest") throw new Error();
  response = async () => {
    throw new Error("lost");
  };
  hidden = true;
  view.rerender({ ...rest, phase: { ...rest.phase, target: 75 } });
  await tick(74000);
  response = async () => {
    response = undefined;
    throw { status: 400 };
  };
  window.dispatchEvent(new Event("online"));
  await tick(20000);
  release();
  expect(commands.map((c) => c.action)).toEqual([
    "schedule",
    "schedule",
    "schedule",
    "cancel",
  ]);
  expect(Number(commands.at(-1)?.revision)).toBeGreaterThan(
    Number(commands[1]?.revision),
  );
  expect(played).toBe(0);
});
