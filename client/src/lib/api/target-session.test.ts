import { afterEach, expect, it, vi } from "vitest";
import { putExerciseTargetsById } from "@/client/sdk.gen";
import "./client-config";

const { getUser, notify } = vi.hoisted(() => {
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost/api");
  return { getUser: vi.fn(), notify: vi.fn() };
});

vi.mock("@/stack", () => ({ stackClientApp: { getUser } }));
vi.mock("sonner", () => ({ toast: { error: notify } }));

function session(id: string) {
  return {
    id,
    _internalSession: {},
    getAuthJson: async () => ({ accessToken: "fixture" }),
    signOut: vi.fn().mockResolvedValue(undefined),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each(["another account", "a new login", "the original session"])(
  "limits a delayed target save 401 to its sender after switching to %s",
  async (replacement) => {
    const original = session("owner");
    const current =
      replacement === "the original session"
        ? original
        : session(replacement === "a new login" ? "owner" : "other");
    getUser.mockResolvedValue(original);
    const transport = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        expect((input as Request).headers.has("x-fittrack-expected-user")).toBe(
          false,
        );
        getUser.mockResolvedValue(current);
        return Response.json({ message: "expired" }, { status: 401 });
      });
    await expect(
      putExerciseTargetsById({
        path: { id: 7 },
        headers: { "x-fittrack-expected-user": original.id },
        body: { unit: "lb", reps: 5, version: 0 },
        throwOnError: true,
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(transport).toHaveBeenCalledOnce();
    expect(current.signOut).toHaveBeenCalledTimes(current === original ? 1 : 0);
    expect(notify).toHaveBeenCalledTimes(current === original ? 1 : 0);
  },
);
