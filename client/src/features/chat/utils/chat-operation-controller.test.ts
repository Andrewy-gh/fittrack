import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSessionState } from "./chat-session-types";

const { mockGetConversation, mockReportTelemetry, mockStopRun } = vi.hoisted(
  () => ({
    mockGetConversation: vi.fn(),
    mockReportTelemetry: vi.fn(),
    mockStopRun: vi.fn(),
  }),
);

vi.mock(import("@/features/chat/api/ai-chat"), async (importOriginal) => ({
  ...(await importOriginal()),
  getAIChatConversation: mockGetConversation,
  reportAIChatTelemetry: mockReportTelemetry,
  stopAIChatRun: mockStopRun,
}));

import { ChatOperationController } from "./chat-operation-controller";

function createController() {
  const state: ChatSessionState = {
    setConversation: vi.fn(),
    setMessages: vi.fn(),
    setPrompt: vi.fn(),
    setIsLoadingConversation: vi.fn(),
    setLoadError: vi.fn(),
    setIsSavingWorkoutDraft: vi.fn(),
    setLatestWorkoutDraftMessageId: vi.fn(),
  };
  const controller = new ChatOperationController({
    state,
    onConversationCreated: vi.fn().mockResolvedValue(undefined),
    onPromptStarted: vi.fn(),
    onNewConversationCreated: vi.fn(),
  });
  return { controller, state };
}

describe("ChatOperationController", () => {
  beforeEach(() => {
    mockGetConversation.mockReset();
    mockReportTelemetry.mockReset().mockResolvedValue(undefined);
    mockStopRun.mockReset();
  });

  it("publishes cached snapshots for starting and streaming transitions", () => {
    const { controller } = createController();
    controller.attach();
    const listener = vi.fn();
    controller.subscribe(listener);

    const idle = controller.getSnapshot();
    expect(controller.getSnapshot()).toBe(idle);
    const operation = controller.beginOperation(null);
    expect(operation).not.toBeNull();
    expect(controller.getSnapshot()).toEqual({
      phase: "starting",
      conversationId: null,
      runId: null,
      assistantMessageId: null,
    });
    expect(controller.getSnapshot()).toBe(controller.getSnapshot());

    if (!operation) throw new Error("Expected an attached operation");
    controller.adoptConversation(operation, 41);
    const attempt = controller.beginAttempt(operation, "stream");
    expect(attempt).not.toBeNull();
    controller.markStreaming(operation!, attempt!, 91, 61);
    expect(controller.getSnapshot()).toEqual({
      phase: "streaming",
      conversationId: 41,
      runId: 91,
      assistantMessageId: 61,
    });
    expect(listener).toHaveBeenCalled();
  });

  it("uses attempt identity so late cleanup cannot finish a replacement", () => {
    const { controller } = createController();
    controller.attach();
    const operation = controller.beginOperation(41)!;
    const stream = controller.beginAttempt(operation, "stream")!;
    const recovery = controller.beginAttempt(operation, "recovery")!;

    expect(stream.controller.signal.aborted).toBe(true);
    expect(controller.finishAttempt(operation, stream)).toBe(false);
    expect(controller.ownsAttempt(operation, recovery)).toBe(true);
    expect(controller.getSnapshot().phase).toBe("recovering");
  });

  it("invalidates an old attempt before its synchronous abort callbacks run", () => {
    const { controller } = createController();
    controller.attach();
    const operation = controller.beginOperation(41);
    if (!operation) throw new Error("Expected an attached operation");
    const stream = controller.beginAttempt(operation, "stream");
    if (!stream) throw new Error("Expected a stream attempt");
    let acceptedLateStart: boolean | undefined;
    stream.controller.signal.addEventListener("abort", () => {
      acceptedLateStart = controller.markStreaming(operation, stream, 91, 61);
    });

    const recovery = controller.beginAttempt(operation, "recovery");

    expect(acceptedLateStart).toBe(false);
    expect(controller.getSnapshot()).toEqual({
      phase: "recovering",
      conversationId: 41,
      runId: null,
      assistantMessageId: null,
    });
    if (!recovery) throw new Error("Expected a recovery attempt");
    expect(controller.ownsAttempt(operation, recovery)).toBe(true);
  });

  it("adopts the created route but detaches for different navigation", async () => {
    mockGetConversation.mockResolvedValue({
      conversation: { id: 42 },
      messages: [],
      active_run: null,
    });
    const { controller } = createController();
    controller.attach();
    const operation = controller.beginOperation(null)!;
    expect(controller.adoptConversation(operation, 41)).toBe(true);
    const attempt = controller.beginAttempt(operation, "stream")!;
    controller.handleRoute(41);
    expect(controller.ownsAttempt(operation, attempt)).toBe(true);
    expect(mockGetConversation).not.toHaveBeenCalled();

    controller.handleRoute(42);
    expect(attempt.controller.signal.aborted).toBe(true);
    expect(controller.getSnapshot().phase).toBe("idle");
    expect(mockGetConversation).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("invalidates old callbacks across Strict Mode attachment replay", () => {
    const { controller } = createController();
    const firstAttachment = controller.attach();
    const oldOperation = controller.beginOperation(41)!;
    const oldAttempt = controller.beginAttempt(oldOperation, "stream")!;

    controller.detach(firstAttachment);
    const secondAttachment = controller.attach();
    const currentOperation = controller.beginOperation(42)!;
    const currentAttempt = controller.beginAttempt(currentOperation, "stream")!;

    expect(oldAttempt.controller.signal.aborted).toBe(true);
    expect(controller.markStreaming(oldOperation, oldAttempt, 91, 61)).toBe(
      false,
    );
    expect(controller.ownsAttempt(currentOperation, currentAttempt)).toBe(true);
    expect(secondAttachment.active).toBe(true);
  });

  it("cannot publish a pending Stop result into a later attachment", async () => {
    let resolveStop!: (value: {
      conversation_id: number;
      run_id: number;
      message_id: number;
      status: "stopped";
      text: string;
      sequence: number;
    }) => void;
    mockStopRun.mockReturnValue(
      new Promise((resolve) => {
        resolveStop = resolve;
      }),
    );
    const { controller, state } = createController();
    const firstAttachment = controller.attach();
    const oldOperation = controller.beginOperation(41)!;
    const oldAttempt = controller.beginAttempt(oldOperation, "stream")!;
    controller.markStreaming(oldOperation, oldAttempt, 91, 61);

    const stopPromise = controller.stopRun();
    controller.detach(firstAttachment);
    controller.attach();
    const nextOperation = controller.beginOperation(42)!;
    const nextAttempt = controller.beginAttempt(nextOperation, "stream")!;
    controller.markStreaming(nextOperation, nextAttempt, 92, 82);

    resolveStop({
      conversation_id: 41,
      run_id: 91,
      message_id: 61,
      status: "stopped",
      text: "old response",
      sequence: 2,
    });
    await stopPromise;

    expect(controller.getSnapshot()).toEqual({
      phase: "streaming",
      conversationId: 42,
      runId: 92,
      assistantMessageId: 82,
    });
    expect(state.setMessages).toHaveBeenCalledTimes(1);
  });

  it("moves a hung Stop request to retryable recovery after its deadline", async () => {
    vi.useFakeTimers();
    try {
      mockStopRun.mockReturnValue(new Promise(() => undefined));
      mockGetConversation.mockRejectedValue(new Error("Reload failed"));
      const { controller } = createController();
      controller.attach();
      const operation = controller.beginOperation(41)!;
      const attempt = controller.beginAttempt(operation, "stream")!;
      controller.markStreaming(operation, attempt, 91, 61);

      const stopPromise = controller.stopRun();
      await vi.advanceTimersByTimeAsync(15_000);
      await stopPromise;

      expect(controller.getSnapshot()).toEqual({
        phase: "recovering",
        conversationId: 41,
        runId: 91,
        assistantMessageId: 61,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { stopRejects: false, expectedPhase: "idle" },
    { stopRejects: true, expectedPhase: "recovering" },
  ] as const)(
    "bounds reconciliation reloads after Stop (rejects: $stopRejects)",
    async ({ stopRejects, expectedPhase }) => {
      vi.useFakeTimers();
      try {
        if (stopRejects) {
          mockStopRun.mockRejectedValue(new Error("Stop failed"));
        } else {
          mockStopRun.mockResolvedValue({
            conversation_id: 41,
            run_id: 91,
            message_id: 61,
            status: "completed",
            text: "completed response",
            sequence: 2,
          });
        }
        mockGetConversation.mockReturnValue(new Promise(() => undefined));
        const { controller } = createController();
        controller.attach();
        const operation = controller.beginOperation(41)!;
        const attempt = controller.beginAttempt(operation, "stream")!;
        controller.markStreaming(operation, attempt, 91, 61);

        const stopPromise = controller.stopRun();
        await vi.waitFor(() => {
          expect(mockGetConversation).toHaveBeenCalledTimes(1);
        });
        await vi.advanceTimersByTimeAsync(15_000);
        await stopPromise;

        expect(controller.getSnapshot().phase).toBe(expectedPhase);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("enters stopping, aborts local work, and ignores late cleanup immediately", async () => {
    let resolveStop!: (value: {
      conversation_id: number;
      run_id: number;
      message_id: number;
      status: "stopped";
      text: string;
      sequence: number;
    }) => void;
    mockStopRun.mockReturnValue(
      new Promise((resolve) => {
        resolveStop = resolve;
      }),
    );
    const { controller, state } = createController();
    controller.attach();
    const operation = controller.beginOperation(41)!;
    const attempt = controller.beginAttempt(operation, "stream")!;
    controller.markStreaming(operation, attempt, 91, 61);

    const stopPromise = controller.stopRun();
    expect(mockStopRun).toHaveBeenCalledWith(41, 91);
    expect(controller.getSnapshot().phase).toBe("stopping");
    expect(attempt.controller.signal.aborted).toBe(true);
    expect(controller.finishAttempt(operation, attempt)).toBe(false);
    expect(controller.finishOperation(operation)).toBe(false);
    expect(state.setMessages).toHaveBeenCalledTimes(1);

    await controller.stopRun();
    expect(mockStopRun).toHaveBeenCalledTimes(1);

    resolveStop({
      conversation_id: 41,
      run_id: 91,
      message_id: 61,
      status: "stopped",
      text: "partial response",
      sequence: 2,
    });
    await stopPromise;

    expect(controller.getSnapshot().phase).toBe("idle");
    expect(state.setMessages).toHaveBeenCalledTimes(2);
  });
});
