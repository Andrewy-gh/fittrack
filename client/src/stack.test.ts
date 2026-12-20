import { BroadcastChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";

const projectId = "11111111-2222-4333-8444-555555555555";
const sessionChannelName = "fittrack.stack-session";
const loadRuntime = vi.fn();

vi.mock("./stack-runtime", () => {
  loadRuntime();
  return { app: { getUser: async () => ({ id: "existing-user" }) } };
});

async function boot(path = "/", cookie = "") {
  vi.resetModules();
  vi.stubEnv("VITE_PROJECT_ID", projectId);
  vi.stubEnv("VITE_PUBLISHABLE_CLIENT_KEY", "pck_test");
  vi.spyOn(document, "cookie", "get").mockReturnValue(cookie);
  window.history.replaceState({}, "", path);
  return import("./stack");
}

describe("Stack session discovery", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    loadRuntime.mockClear();
    window.history.replaceState({}, "", "/");
  });

  it.each(["focus", "visibilitychange"])(
    "discovers a session on %s without Cookie Store or a cross-tab signal",
    async (event) => {
      vi.stubGlobal("cookieStore", undefined);
      vi.stubGlobal("BroadcastChannel", undefined);
      const stack = await boot("/", "theme=dark");
      expect(await stack.stackClientApp?.getUser()).toBeNull();
      expect(loadRuntime).not.toHaveBeenCalled();
      const changed = vi.fn();
      const unsubscribe = stack.subscribeStackAuthActivation(changed);
      try {
        vi.spyOn(document, "cookie", "get").mockReturnValue(
          "stack-refresh=token",
        );
        const target = event === "focus" ? window : document;
        target.dispatchEvent(new Event(event));
        expect(changed).toHaveBeenCalledOnce();
        expect(await stack.stackClientApp?.getUser()).toMatchObject({
          id: "existing-user",
        });
      } finally {
        unsubscribe();
      }
    },
  );

  it("does not reread cookies while a guest tab idles without Cookie Store", async () => {
    vi.stubGlobal("cookieStore", undefined);
    vi.useFakeTimers();
    const stack = await boot();
    const readCookie = vi.spyOn(document, "cookie", "get");
    const unsubscribe = stack.subscribeStackAuthActivation(vi.fn());
    try {
      readCookie.mockClear();
      vi.advanceTimersByTime(10_000);
      expect(readCookie).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("checks for a cookie on a cross-tab sign-in signal without waiting for focus", async () => {
    vi.stubGlobal("cookieStore", undefined);
    const stack = await boot();
    vi.stubGlobal("BroadcastChannel", BroadcastChannel);
    const changed = vi.fn();
    const unsubscribe = stack.subscribeStackAuthActivation(changed);
    const sender = new BroadcastChannel(sessionChannelName);
    try {
      const readCookie = vi.spyOn(document, "cookie", "get");
      readCookie.mockClear();
      sender.postMessage("unrelated");
      sender.postMessage("session-changed");
      await vi.waitFor(() => expect(readCookie).toHaveBeenCalledOnce());
      expect(stack.isStackAuthActivated()).toBe(false);

      readCookie.mockReturnValue("stack-refresh=token");
      sender.postMessage("session-changed");
      await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
      expect(await stack.stackClientApp?.getUser()).toMatchObject({
        id: "existing-user",
      });
    } finally {
      sender.close();
      unsubscribe();
    }
  });

  it.each([
    "stack-access=token",
    "stack-refresh=token",
    `stack-refresh-${projectId}=token`,
    `stack-refresh-${projectId}--default=token`,
    `__Host-stack-refresh-${projectId}--default=token`,
  ])(
    "lets Stack resolve existing sessions before guest routing for %s",
    async (cookie) => {
      const stack = await boot("/", cookie);
      expect(stack.isStackAuthActivated()).toBe(true);
      expect(await stack.stackClientApp?.getUser()).toMatchObject({
        id: "existing-user",
      });
    },
  );

  it("boots the provider before exchanging the code and signals other tabs on departure with a session", async () => {
    vi.stubGlobal("cookieStore", undefined);
    const stack = await boot("/handler/oauth-callback");
    expect(stack.isStackAuthActivated()).toBe(true);

    vi.stubGlobal("BroadcastChannel", BroadcastChannel);
    const receiver = new window.BroadcastChannel(sessionChannelName);
    const messages: unknown[] = [];
    receiver.onmessage = (event: MessageEvent<unknown>) => {
      messages.push(event.data);
    };

    const stopWatching = stack.watchStackOAuthCallbackExit();
    try {
      window.dispatchEvent(new Event("pagehide"));
      vi.spyOn(document, "cookie", "get").mockReturnValue(
        "stack-refresh=token",
      );
      window.dispatchEvent(new Event("pagehide"));
      await vi.waitFor(() => expect(messages).toEqual(["session-changed"]));
    } finally {
      stopWatching?.();
      receiver.close();
    }
  });
});
