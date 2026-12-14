import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/client/client.gen";
import type { WorkoutClock } from "../utils/timing";
import { pauseOrResume } from "../utils/timing";
import { useWorkoutAlerts, workoutDeadline } from "./use-workout-alerts";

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
let hidden = false;
const commands: Record<string, unknown>[] = [];
const registration = {
  active: {},
  pushManager: {
    subscribe: async () => ({}),
    getSubscription: async () => ({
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
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() =>
    hidden ? "hidden" : "visible",
  );
  vi.stubGlobal("AudioContext", TestAudio);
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

it("keeps the backup until the local chime starts", async () => {
  await enabled();
  await tick(88000);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "hold"]);
  await tick(2000);
  expect(played).toBe(2);
  expect(commands.map((c) => c.action)).toEqual(["schedule", "hold", "cancel"]);
  expect(commands[2]?.revision).toBeGreaterThan(Number(commands[0]?.revision));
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
