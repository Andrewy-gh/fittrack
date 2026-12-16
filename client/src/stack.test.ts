import { afterEach, describe, expect, it, vi } from "vitest";

const projectId = "11111111-2222-4333-8444-555555555555";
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
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    loadRuntime.mockClear();
    window.history.replaceState({}, "", "/");
  });

  it("keeps guest API requests free of the SDK until another tab signs in", async () => {
    const stack = await boot("/", "theme=dark");
    expect(await stack.stackClientApp?.getUser()).toBeNull();
    expect(loadRuntime).not.toHaveBeenCalled();
    const changed = vi.fn();
    const unsubscribe = stack.subscribeStackAuthActivation(changed);
    try {
      vi.spyOn(document, "cookie", "get").mockReturnValue(
        "stack-refresh=token",
      );
      window.dispatchEvent(new Event("focus"));
      expect(changed).toHaveBeenCalledOnce();
      expect(await stack.stackClientApp?.getUser()).toMatchObject({
        id: "existing-user",
      });
    } finally {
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

  it("boots the provider for callbacks before any session exists", async () => {
    const stack = await boot("/handler/oauth-callback");
    expect(stack.isStackAuthActivated()).toBe(true);
  });
});
