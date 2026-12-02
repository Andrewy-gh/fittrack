import { beforeEach, describe, expect, it, vi } from "vitest";

// Transport tests own their API origin, independently of the worktree proxy.
vi.hoisted(() => {
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost/api");
});

const { getUser } = vi.hoisted(() => ({
  getUser: vi.fn(),
}));

const { applyLocalDevAuthHeader } = vi.hoisted(() => ({
  applyLocalDevAuthHeader: vi.fn((headers: Headers) => {
    headers.set("x-fittrack-dev-e2e-user", "local-e2e-user");
    return headers;
  }),
}));

vi.mock("@/stack", () => ({
  stackClientApp: {
    getUser,
  },
}));

vi.mock("@/lib/local-dev-auth", () => ({
  applyLocalDevAuthHeader,
}));

import "@/lib/api/client-config";
import {
  deleteAllAIChatHistory,
  pollAIChatConversationUntilSettled,
  reportAIChatTelemetry,
  resumeAIChatMessageStream,
  requestAIChatMessageRecovery,
  saveAIChatLatestWorkoutDraft,
  stopAIChatRun,
  streamAIChatMessage,
} from "./ai-chat";
import type { AIChatStreamDoneEvent } from "./ai-chat";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const syntheticAccessToken = "synthetic-token";

function syntheticUser(id: string) {
  return {
    id,
    _internalSession: {},
    getAuthJson: vi
      .fn()
      .mockResolvedValue({ accessToken: syntheticAccessToken }),
    signOut: vi.fn().mockResolvedValue(undefined),
  };
}

const chatRequests = [
  ["generated", deleteAllAIChatHistory],
  ["raw", () => stopAIChatRun(41, 51)],
] as const;

function latestRequest(): Request {
  return vi.mocked(fetch).mock.calls.at(-1)?.[0] as Request;
}

function expectDoneEvent(
  event: unknown,
): asserts event is AIChatStreamDoneEvent {
  expect(event).toMatchObject({ type: "done" });
}

describe("ai chat api wrapper", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    getUser.mockReset();
    applyLocalDevAuthHeader.mockClear();
    getUser.mockResolvedValue(syntheticUser("user-a"));
  });

  it("deletes the authenticated user's complete AI chat collection", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 204 }),
    );

    await deleteAllAIChatHistory();

    const request = latestRequest();
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe("http://localhost/api/ai/conversations");
    expect(request.headers.get("x-stack-access-token")).toBe(
      syntheticAccessToken,
    );
  });

  it("sends related telemetry as one authenticated keepalive request", async () => {
    const transport = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 202 }));
    const stream = {
      category: "stream",
      outcome: "server_error",
      stage: "pre_start",
    } as const;
    const ux = { category: "ux", outcome: "failure_toast_shown" } as const;

    await reportAIChatTelemetry(stream, ux);

    expect(transport).toHaveBeenCalledTimes(1);
    const request = latestRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe("http://localhost/api/ai/chat/telemetry/batch");
    expect(request.keepalive).toBe(true);
    expect(request.headers.get("x-stack-access-token")).toBe(
      syntheticAccessToken,
    );
    expect(await request.json()).toEqual([stream, ux]);
  });

  it("falls back to the local dev auth header when Stack has no user", async () => {
    getUser.mockResolvedValue(null);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          conversation_id: 41,
          status: "queued",
        }),
        {
          status: 202,
          headers: {
            "Content-Type": "application/json",
          },
        },
      ),
    );

    await requestAIChatMessageRecovery(41);

    expect(applyLocalDevAuthHeader).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.any(Request));

    const request = latestRequest();
    expect(request.url).toContain("/api/ai/conversations/41/messages/recover");
    expect(request.headers.get("x-fittrack-dev-e2e-user")).toBe(
      "local-e2e-user",
    );
  });

  it.each([
    ["start", () => streamAIChatMessage(41, "hello")],
    ["stop", () => stopAIChatRun(41, 51)],
    ["resume", () => resumeAIChatMessageStream(41, 51, 3)],
  ])(
    "handles a JSON 401 from %s like an expired session",
    async (_name, run) => {
      const user = syntheticUser("user-a");
      getUser.mockResolvedValue(user);
      const toast = vi.spyOn((await import("sonner")).toast, "error");
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({ message: "expired", request_id: "req-1" }),
          { status: 401, statusText: "Unauthorized" },
        ),
      );

      await expect(run()).rejects.toEqual({
        message: "expired",
        request_id: "req-1",
      });
      await vi.waitFor(() => expect(user.signOut).toHaveBeenCalledOnce());
      expect(toast).toHaveBeenCalledOnce();
      expect(toast).toHaveBeenCalledWith(
        "Session expired. Please log in again.",
      );
    },
  );

  describe.each(chatRequests)("%s JSON 401", (wrapper, run) => {
    it.each(["another account", "a new session on the same account"])(
      "does not expire %s after dispatch",
      async (replacement) => {
        const original = syntheticUser("old");
        const current = syntheticUser(
          replacement === "another account" ? "new" : "old",
        );
        const dispatched = deferred<void>();
        const reply = deferred<Response>();
        getUser.mockResolvedValue(original);
        const notice = vi.spyOn((await import("sonner")).toast, "error");
        const transport = vi
          .spyOn(globalThis, "fetch")
          .mockImplementation(() => {
            dispatched.resolve();
            return reply.promise;
          });

        const result = run();
        await dispatched.promise;
        getUser.mockResolvedValue(current);
        reply.resolve(
          Response.json(
            { message: "expired", request_id: "req-1" },
            { status: 401 },
          ),
        );

        const error = { message: "expired", request_id: "req-1" };
        await expect(result).rejects.toEqual(
          wrapper === "generated" ? { ...error, status: 401 } : error,
        );
        expect(current.signOut).not.toHaveBeenCalled();
        expect(original.signOut).not.toHaveBeenCalled();
        expect(notice).not.toHaveBeenCalled();
        expect(transport).toHaveBeenCalledOnce();
      },
    );

    it.each([
      ["non-JSON 401", 401, "not json", "Unauthorized", "401 Unauthorized"],
      ["JSON 403", 403, '{"message":"forbidden"}', "Forbidden", "forbidden"],
    ] as const)(
      "preserves the operation error without expiry effects for %s",
      async (_name, status, body, statusText, message) => {
        const user = syntheticUser("user-a");
        getUser.mockResolvedValue(user);
        const notice = vi.spyOn((await import("sonner")).toast, "error");
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
          new Response(body, { status, statusText }),
        );

        await expect(run()).rejects.toEqual(
          wrapper === "generated"
            ? {
                // Preserve the generated client's existing JSON parser error.
                message:
                  status === 401 ? expect.stringMatching(/JSON/) : message,
                status,
              }
            : { message },
        );
        expect(user.signOut).not.toHaveBeenCalled();
        expect(notice).not.toHaveBeenCalled();
      },
    );
  });

  it("coalesces generated and raw 401s only while that session's sign-out is pending", async () => {
    const pendingSignOut = deferred<void>();
    const user = syntheticUser("user-a");
    user.signOut.mockReturnValueOnce(pendingSignOut.promise);
    getUser.mockResolvedValue(user);
    const notice = vi.spyOn((await import("sonner")).toast, "error");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        Response.json({ message: "expired" }, { status: 401 }),
      );

    try {
      await expect(stopAIChatRun(41, 51)).rejects.toEqual({
        message: "expired",
      });
      await vi.waitFor(() => expect(user.signOut).toHaveBeenCalledOnce());

      // A new user object and a refreshed credential can represent the same session.
      getUser.mockResolvedValue({
        ...user,
        getAuthJson: async () => ({ accessToken: "refreshed-synthetic-token" }),
      });
      await Promise.all([
        expect(deleteAllAIChatHistory()).rejects.toEqual({
          message: "expired",
          status: 401,
        }),
        expect(streamAIChatMessage(41, "hello")).rejects.toEqual({
          message: "expired",
        }),
      ]);
      expect(user.signOut).toHaveBeenCalledOnce();
      expect(notice).toHaveBeenCalledOnce();

      const laterSession = syntheticUser(user.id);
      getUser.mockResolvedValue(laterSession);
      await expect(deleteAllAIChatHistory()).rejects.toEqual({
        message: "expired",
        status: 401,
      });
      await vi.waitFor(() =>
        expect(laterSession.signOut).toHaveBeenCalledOnce(),
      );
      expect(notice).toHaveBeenCalledTimes(2);

      pendingSignOut.reject(new Error("synthetic sign-out failure"));
      await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());

      // A subsequent 401 from the still-active session can notify after failure.
      getUser.mockResolvedValue(user);
      await expect(stopAIChatRun(41, 51)).rejects.toEqual({
        message: "expired",
      });
      await vi.waitFor(() => expect(user.signOut).toHaveBeenCalledTimes(2));
      expect(notice).toHaveBeenCalledTimes(3);
      expect(transport).toHaveBeenCalledTimes(5);
    } finally {
      pendingSignOut.resolve();
    }
  });

  it("ignores late 401s after expiry and can expire a new login to the same account", async () => {
    const original = syntheticUser("user-a");
    original.signOut.mockImplementation(async () => {
      getUser.mockResolvedValue(null);
    });
    getUser.mockResolvedValue(original);
    const notice = vi.spyOn((await import("sonner")).toast, "error");
    const dispatched = deferred<void>();
    const lateReply = deferred<Response>();
    const expired = () =>
      Response.json({ message: "expired" }, { status: 401 });
    vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(() => {
        dispatched.resolve();
        return lateReply.promise;
      })
      .mockImplementation(async () => expired());

    const lateError = expect(streamAIChatMessage(41, "hello")).rejects.toEqual({
      message: "expired",
    });
    await dispatched.promise;
    await expect(stopAIChatRun(41, 51)).rejects.toEqual({ message: "expired" });
    await vi.waitFor(() => expect(original.signOut).toHaveBeenCalledOnce());

    const relogged = syntheticUser(original.id);
    getUser.mockResolvedValue(relogged);
    lateReply.resolve(expired());
    await lateError;
    expect(relogged.signOut).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledOnce();

    await expect(deleteAllAIChatHistory()).rejects.toEqual({
      message: "expired",
      status: 401,
    });
    await vi.waitFor(() => expect(relogged.signOut).toHaveBeenCalledOnce());
    expect(original.signOut).toHaveBeenCalledOnce();
    expect(notice).toHaveBeenCalledTimes(2);
  });

  it("still notifies when looking up the current user fails", async () => {
    const user = syntheticUser("user-a");
    getUser
      .mockResolvedValueOnce(user)
      .mockRejectedValueOnce(new Error("unavailable"));
    const toast = vi.spyOn((await import("sonner")).toast, "error");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: 401 }),
    );

    await expect(stopAIChatRun(41, 51)).rejects.toEqual({ message: "401 " });
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledOnce();
    expect(user.signOut).not.toHaveBeenCalled();
  });

  it("parses JSON preflight errors before SSE parsing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "runtime unavailable" }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
        },
      }),
    );

    await expect(streamAIChatMessage(41, "hello")).rejects.toEqual({
      message: "runtime unavailable",
    });
    const body = fetchSpy.mock.calls[0]?.[1]?.body;
    expect(typeof body).toBe("string");
    expect(JSON.parse(body as string)).toEqual({
      prompt: "hello",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
  });

  it("streams start delta done events in order", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            [
              "event: start",
              'data: {"type":"start","conversation_id":41,"run_id":51,"message_id":61}',
              "",
              "event: delta",
              'data: {"type":"delta","delta":"hello "}',
              "",
              "event: done",
              'data: {"type":"done","conversation_id":41,"run_id":51,"message_id":61,"text":"hello world"}',
              "",
              "",
            ].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const seen: string[] = [];
    const result = await streamAIChatMessage(41, "hello", {
      onStart: () => seen.push("start"),
      onDelta: (event) => seen.push(event.delta ?? ""),
      onDone: () => seen.push("done"),
    });

    expect(seen).toEqual(["start", "hello ", "done"]);
    expect(result.endedWithError).toBe(false);
    expectDoneEvent(result.doneEvent);
    expect(result.doneEvent.text).toBe("hello world");
  });

  it("parses workout draft payloads from done events", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            [
              "event: start",
              'data: {"type":"start","conversation_id":41,"run_id":51,"message_id":61}',
              "",
              "event: done",
              'data: {"type":"done","conversation_id":41,"run_id":51,"message_id":61,"text":"I put together a structured workout draft for you.","workout_draft":{"date":"2026-04-20T12:00:00Z","workoutFocus":"pull","exercises":[{"name":"Chest Supported Row","sets":[{"reps":10,"setType":"working"}]}]}}',
              "",
              "",
            ].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const result = await streamAIChatMessage(41, "build me a pull workout");

    expectDoneEvent(result.doneEvent);
    expect(result.doneEvent.workout_draft).toEqual({
      date: "2026-04-20T12:00:00Z",
      workoutFocus: "pull",
      exercises: [
        {
          name: "Chest Supported Row",
          sets: [{ reps: 10, setType: "working" }],
        },
      ],
    });
  });

  it("accepts completed done events when the server omits empty text", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            [
              "event: done",
              'data: {"type":"done","conversation_id":41,"run_id":51,"message_id":61}',
              "",
              "",
            ].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const onDone = vi.fn();

    const result = await streamAIChatMessage(41, "hello", { onDone });

    expectDoneEvent(result.doneEvent);
    expect(result.endedWithError).toBe(false);
    expect(result.doneEvent.text).toBe("");
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ type: "done", text: "" }),
    );
  });

  it.each([
    {
      label: "completed",
      statusField: { status: "completed" },
      expected: { status: "completed" },
    },
    {
      label: "stopped",
      statusField: { status: "stopped" },
      expected: { status: "stopped" },
    },
    { label: "omitted", statusField: {}, expected: {} },
    { label: "unknown", statusField: { status: "future" }, expected: {} },
  ])(
    "validates a resumed done event with $label status",
    async ({ statusField, expected }) => {
      const payload = JSON.stringify({
        type: "done",
        text: "final",
        ...statusField,
      });
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(`event: done\ndata: ${payload}\n\n`, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      );
      const onDone = vi.fn();

      const result = await resumeAIChatMessageStream(41, 51, 3, { onDone });

      const doneEvent = { type: "done", text: "final", ...expected };
      expect(result.endedWithError).toBe(false);
      expect(result.doneEvent).toStrictEqual(doneEvent);
      expect(onDone).toHaveBeenCalledExactlyOnceWith(doneEvent);
    },
  );

  it.each([42, null])(
    "rejects a resumed done event with non-string status %s",
    async (status) => {
      const payload = JSON.stringify({ type: "done", status });
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(`event: done\ndata: ${payload}\n\n`, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      );
      const onDone = vi.fn();

      await expect(
        resumeAIChatMessageStream(41, 51, 3, { onDone }),
      ).rejects.toThrow("AI chat stream event status must be a string");
      expect(onDone).not.toHaveBeenCalled();
    },
  );

  it("resumes a chat stream after a sequence cursor", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            [
              "event: start",
              'data: {"type":"start","conversation_id":41,"run_id":51,"message_id":61,"sequence":3}',
              "",
              "event: delta",
              'data: {"type":"delta","delta":"world","sequence":4}',
              "",
              "event: done",
              'data: {"type":"done","conversation_id":41,"run_id":51,"message_id":61,"text":"hello world","sequence":4,"workout_draft":{"date":"2026-04-20T12:00:00Z","exercises":[{"name":"Goblet Squat","sets":[{"reps":10,"setType":"working"}]}]}}',
              "",
              "",
            ].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const seen: Array<string | number> = [];
    const result = await resumeAIChatMessageStream(41, 51, 3, {
      onStart: (event) => seen.push(event.sequence ?? -1),
      onDelta: (event) => seen.push(event.sequence ?? -1),
      onDone: () => seen.push("done"),
    });

    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        method: "GET",
      }),
    );
    // Direct tests use a relative base; managed unit mode supplies an absolute
    // one. Both must preserve the complete endpoint and sequence cursor.
    const url = vi.mocked(fetch).mock.calls.at(-1)?.[0];
    expect(new URL(String(url), "http://localhost").href).toBe(
      "http://localhost/api/ai/conversations/41/messages/stream/resume?runId=51&afterSequence=3",
    );
    expect(seen).toEqual([3, 4, "done"]);
    expectDoneEvent(result.doneEvent);
    expect(result.doneEvent.sequence).toBe(4);
    expect(result.doneEvent.workout_draft?.date).toBe("2026-04-20T12:00:00Z");
  });

  it("suppresses duplicate SSE chunks by event id", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            [
              "id: 1",
              "event: start",
              'data: {"type":"start","conversation_id":41,"run_id":51,"message_id":61}',
              "",
              "id: 1",
              "event: start",
              'data: {"type":"start","conversation_id":41,"run_id":51,"message_id":61}',
              "",
              "id: 2",
              "event: done",
              'data: {"type":"done","conversation_id":41,"run_id":51,"message_id":61,"text":"hello world"}',
              "",
              "",
            ].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const seen: string[] = [];
    await streamAIChatMessage(41, "hello", {
      onStart: () => seen.push("start"),
      onDone: () => seen.push("done"),
    });

    expect(seen).toEqual(["start", "done"]);
  });

  it("fails when the SSE stream ends before a terminal event", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            [
              "id: 1",
              "event: start",
              'data: {"type":"start","conversation_id":41,"run_id":51,"message_id":61}',
              "",
              "",
            ].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    await expect(streamAIChatMessage(41, "hello")).rejects.toThrow(
      "AI chat stream ended before a terminal event",
    );
  });

  it("rejects malformed SSE event JSON before handlers receive it", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            ["event: delta", 'data: {"type":"delta"', "", ""].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const onDelta = vi.fn();

    await expect(streamAIChatMessage(41, "hello", { onDelta })).rejects.toThrow(
      "Invalid AI chat stream event JSON",
    );
    expect(onDelta).not.toHaveBeenCalled();
  });

  it("rejects SSE event variants that are missing required payload fields", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            ["event: delta", 'data: {"type":"delta"}', "", ""].join("\n"),
          ),
        );
        controller.close();
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
        },
      }),
    );

    const onDelta = vi.fn();

    await expect(streamAIChatMessage(41, "hello", { onDelta })).rejects.toThrow(
      "AI chat stream event delta must be a string",
    );
    expect(onDelta).not.toHaveBeenCalled();
  });

  it.each(["streaming message", "active run with a terminal message"] as const)(
    "keeps polling persisted state while there is a %s",
    async (pendingState) => {
      const onStreaming = vi.fn().mockResolvedValue(undefined);
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              conversation: {
                id: 41,
                created_at: "2026-03-26T17:00:00Z",
                updated_at: "2026-03-26T17:00:00Z",
              },
              active_run:
                pendingState === "streaming message"
                  ? undefined
                  : {
                      id: 51,
                      assistant_message_id: 61,
                      status: "streaming",
                      latest_sequence: 1,
                    },
              messages: [
                {
                  id: 61,
                  conversation_id: 41,
                  role: "assistant",
                  content: "partial",
                  status:
                    pendingState === "streaming message"
                      ? "streaming"
                      : "completed",
                  created_at: "2026-03-26T17:00:00Z",
                  updated_at: "2026-03-26T17:00:01Z",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              conversation: {
                id: 41,
                created_at: "2026-03-26T17:00:00Z",
                updated_at: "2026-03-26T17:00:02Z",
              },
              messages: [
                {
                  id: 61,
                  conversation_id: 41,
                  role: "assistant",
                  content: "complete",
                  status: "completed",
                  created_at: "2026-03-26T17:00:00Z",
                  updated_at: "2026-03-26T17:00:02Z",
                  completed_at: "2026-03-26T17:00:02Z",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );

      const detail = await pollAIChatConversationUntilSettled(41, {
        intervalMs: 0,
        timeoutMs: 1000,
        onStreaming,
      });

      expect(detail.messages[0]?.status).toBe("completed");
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      for (const [request] of fetchSpy.mock.calls) {
        expect((request as Request).url).toContain("/api/ai/conversations/41");
        expect((request as Request).method).toBe("GET");
      }
      expect(onStreaming).toHaveBeenCalledTimes(1);
      expect(onStreaming).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: [
            expect.objectContaining({
              status:
                pendingState === "streaming message"
                  ? "streaming"
                  : "completed",
            }),
          ],
        }),
      );
    },
  );

  it("delivers a late persisted response and still times out a run that never settles", async () => {
    vi.useFakeTimers();
    try {
      const startedAt = Date.now();
      let completes = true;
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
        // A stale queued run can still complete after reclaim and generation.
        const settled = completes && Date.now() - startedAt >= 167_000;
        return new Response(
          JSON.stringify({
            conversation: {
              id: 41,
              created_at: "2026-03-26T17:00:00Z",
              updated_at: "2026-03-26T17:00:00Z",
            },
            messages: [
              {
                id: 61,
                conversation_id: 41,
                role: "assistant",
                content: settled ? "late answer" : "partial",
                status: settled ? "completed" : "streaming",
                created_at: "2026-03-26T17:00:00Z",
                updated_at: "2026-03-26T17:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const late = pollAIChatConversationUntilSettled(41);
      const lateResult = late.then(
        (detail) => detail.messages[0]?.content,
        () => "timed out",
      );
      await vi.advanceTimersByTimeAsync(169_000);
      expect(await lateResult).toBe("late answer");

      completes = false;
      const timeout = pollAIChatConversationUntilSettled(41);
      const timeoutResult = timeout.then(
        () => "settled",
        (error: Error) => error.message,
      );
      await vi.advanceTimersByTimeAsync(181_000);
      expect(await timeoutResult).toBe(
        "AI chat recovery timed out while waiting for persisted conversation state",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("requests chat recovery for an active conversation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({ conversation_id: 41, run_id: 61, status: "queued" }),
        {
          status: 202,
          headers: {
            "Content-Type": "application/json",
          },
        },
      ),
    );

    const response = await requestAIChatMessageRecovery(41);

    expect(fetch).toHaveBeenCalledWith(expect.any(Request));
    expect(latestRequest().url).toContain(
      "/api/ai/conversations/41/messages/recover",
    );
    expect(latestRequest().method).toBe("POST");
    expect(response).toEqual({
      conversation_id: 41,
      run_id: 61,
      status: "queued",
    });
  });

  it("keeps a historical draft readable but marks unsupported recommendation context", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          workout_id: 901,
          conversation: {
            id: 41,
            created_at: "2026-03-26T17:00:00Z",
            updated_at: "2026-04-21T12:30:00Z",
            latest_workout_draft: {
              date: "2026-04-21T12:00:00Z",
              recommendations: [{ invalid: true }],
              exercises: [
                { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const conversation = await saveAIChatLatestWorkoutDraft(41);
    expect(conversation.latest_workout_draft).toMatchObject({
      unsupportedRecommendations: true,
      exercises: [
        { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
      ],
    });
  });

  it("saves the latest workout draft through the ai chat endpoint", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          workout_id: 901,
          conversation: {
            id: 41,
            latest_workout_draft: {
              date: "2026-04-21T12:00:00Z",
              recommendations: [
                {
                  exerciseName: "Pushups",
                  recommendation: {
                    exerciseId: 77,
                    readiness: "normal",
                    explanation: "Original context",
                    policyVersion: "exercise-plan-v2",
                  },
                },
              ],
              exercises: [
                {
                  name: "Pushups",
                  catalog_id: "Pushups",
                  sets: [{ reps: 10, setType: "working" }],
                },
              ],
            },
            latest_workout_draft_status: {
              is_saved: true,
              saved_workout_id: 901,
              saved_at: "2026-04-21T12:30:00Z",
            },
            created_at: "2026-03-26T17:00:00Z",
            updated_at: "2026-04-21T12:30:00Z",
          },
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
          },
        },
      ),
    );

    const conversation = await saveAIChatLatestWorkoutDraft(41);

    expect(fetch).toHaveBeenCalledWith(expect.any(Request));
    expect(latestRequest().url).toContain(
      "/api/ai/conversations/41/latest-workout-draft/save",
    );
    expect(latestRequest().method).toBe("POST");
    expect(conversation.id).toBe(41);
    expect(conversation.latest_workout_draft?.exercises[0].catalog_id).toBe(
      "Pushups",
    );
    expect(conversation.latest_workout_draft?.recommendations).toEqual([
      {
        exerciseName: "Pushups",
        recommendation: {
          exerciseId: 77,
          readiness: "normal",
          explanation: "Original context",
          policyVersion: "exercise-plan-v2",
        },
      },
    ]);
    expect(conversation.latest_workout_draft_status?.is_saved).toBe(true);
    expect(conversation.latest_workout_draft_status?.saved_workout_id).toBe(
      901,
    );
  });
});
