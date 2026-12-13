import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AIChatMessage,
  AIChatStreamResult,
  resumeAIChatMessageStream,
  streamAIChatMessage,
} from "../api/ai-chat";
import type { ChatSessionState } from "./chat-session-types";

const {
  mockStream,
  mockResume,
  mockCreate,
  mockRecovery,
  mockGetConversation,
  mockReportTelemetry,
  mockStopRun,
} = vi.hoisted(() => ({
  mockStream: vi.fn<typeof streamAIChatMessage>(),
  mockResume: vi.fn<typeof resumeAIChatMessageStream>(),
  mockCreate: vi.fn(),
  mockRecovery: vi.fn(),
  mockGetConversation: vi.fn(),
  mockReportTelemetry: vi.fn(),
  mockStopRun: vi.fn(),
}));

vi.mock(import("@/features/chat/api/ai-chat"), async (importOriginal) => ({
  ...(await importOriginal()),
  streamAIChatMessage: mockStream,
  resumeAIChatMessageStream: mockResume,
  createAIChatConversation: mockCreate,
  requestAIChatMessageRecovery: mockRecovery,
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

function latestStream() {
  const handlers = mockStream.mock.lastCall?.[2];
  if (!handlers?.signal) throw new Error("Expected a submitted stream");
  return {
    start: (runId: number, messageId: number) =>
      handlers.onStart?.({
        type: "start",
        run_id: runId,
        message_id: messageId,
      }),
    signal: handlers.signal,
  };
}

function startStream(
  controller: ChatOperationController,
  conversationId = 41,
  runId = 91,
  messageId = 61,
) {
  const pending = controller.submitPrompt({ conversationId, prompt: "hello" });
  latestStream().start(runId, messageId);
  return pending;
}

describe("ChatOperationController", () => {
  beforeEach(() => {
    mockGetConversation.mockReset();
    mockReportTelemetry.mockReset().mockResolvedValue(undefined);
    mockStopRun.mockReset();
    mockCreate.mockReset().mockResolvedValue({ id: 41 });
    mockStream
      .mockReset()
      .mockImplementation(() => new Promise(() => undefined));
  });

  it("publishes cached snapshots for starting and streaming transitions", async () => {
    const { controller } = createController();
    controller.attach();
    const listener = vi.fn();
    controller.subscribe(listener);

    const idle = controller.getSnapshot();
    expect(controller.getSnapshot()).toBe(idle);
    void controller.submitPrompt({ conversationId: null, prompt: "hello" });
    expect(controller.getSnapshot()).toEqual({
      phase: "starting",
      conversationId: null,
      runId: null,
      assistantMessageId: null,
    });
    expect(controller.getSnapshot()).toBe(controller.getSnapshot());

    await vi.waitFor(() => expect(mockStream).toHaveBeenCalled());
    latestStream().start(91, 61);
    expect(controller.getSnapshot()).toEqual({
      phase: "streaming",
      conversationId: 41,
      runId: 91,
      assistantMessageId: 61,
    });
    expect(listener).toHaveBeenCalled();
  });

  it("ignores synchronous late starts when recovery replaces the stream", async () => {
    mockStream.mockRejectedValueOnce(new Error("disconnected"));
    mockRecovery.mockReturnValue(new Promise(() => undefined));
    const { controller, state } = createController();
    controller.attach();
    void controller.submitPrompt({ conversationId: 41, prompt: "hello" });
    const stream = latestStream();
    const lateStart = vi.fn(() => stream.start(91, 61));
    stream.signal.addEventListener("abort", lateStart);
    await vi.waitFor(() => expect(mockRecovery).toHaveBeenCalled());
    expect(lateStart).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({
      phase: "recovering",
      conversationId: 41,
      runId: null,
    });
    expect(state.setMessages).toHaveBeenCalledTimes(1);
  });

  it("keeps same-run replay active when the original submission settles after a failed Stop", async () => {
    let rejectOriginal!: (reason: Error) => void;
    mockStream.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectOriginal = reject;
        }),
    );
    let finishReplay!: (result: AIChatStreamResult) => void;
    mockResume.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishReplay = resolve;
        }),
    );
    mockStopRun.mockRejectedValueOnce(new Error("Stop failed"));
    const assistant: AIChatMessage = {
      id: 61,
      conversation_id: 41,
      role: "assistant",
      content: "Partial",
      status: "streaming",
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
    };
    mockGetConversation
      .mockResolvedValueOnce({
        conversation: { id: 41 },
        messages: [assistant],
        active_run: {
          id: 91,
          assistant_message_id: 61,
          latest_sequence: 2,
          status: "streaming",
        },
      })
      .mockResolvedValueOnce({
        conversation: { id: 41 },
        messages: [{ ...assistant, status: "completed" }],
      });
    const { controller, state } = createController();
    let messages: AIChatMessage[] = [];
    vi.mocked(state.setMessages).mockImplementation((update) => {
      messages = typeof update === "function" ? update(messages) : update;
    });
    controller.attach();
    const submission = startStream(controller);
    const stopping = controller.stopRun();
    await vi.waitFor(() =>
      expect(mockResume).toHaveBeenCalledWith(41, 91, 2, expect.anything()),
    );
    rejectOriginal(new Error("original stream aborted"));
    await submission;
    mockResume.mock.lastCall?.[3]?.onDelta?.({
      type: "delta",
      delta: " replayed",
      sequence: 3,
    });
    expect(messages).toEqual([{ ...assistant, content: "Partial replayed" }]);
    finishReplay({
      endedWithError: false,
      doneEvent: {
        type: "done",
        status: "completed",
        text: "Partial replayed",
      },
    });
    await stopping;
  });

  it("adopts the created route but detaches for different navigation", async () => {
    mockGetConversation.mockResolvedValue({
      conversation: { id: 42 },
      messages: [],
      active_run: null,
    });
    const { controller } = createController();
    controller.attach();
    void controller.submitPrompt({ conversationId: null, prompt: "hello" });
    await vi.waitFor(() => expect(mockStream).toHaveBeenCalled());
    const { signal } = latestStream();
    controller.handleRoute(41);
    expect(signal.aborted).toBe(false);
    expect(mockGetConversation).not.toHaveBeenCalled();

    controller.handleRoute(42);
    expect(signal.aborted).toBe(true);
    expect(controller.getSnapshot().phase).toBe("idle");
    expect(mockGetConversation).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("invalidates old callbacks across Strict Mode attachment replay", async () => {
    const { controller } = createController();
    const firstAttachment = controller.attach();
    let rejectPrevious!: (error: Error) => void;
    mockStream.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectPrevious = reject;
        }),
    );
    const previousSubmission = startStream(controller);
    const previous = latestStream();
    controller.detach(firstAttachment);
    const secondAttachment = controller.attach();
    void startStream(controller, 42, 92, 82);
    expect(previous.signal.aborted).toBe(true);
    previous.start(91, 61);
    rejectPrevious(new Error("detached"));
    await previousSubmission;
    expect(controller.getSnapshot()).toEqual({
      phase: "streaming",
      conversationId: 42,
      runId: 92,
      assistantMessageId: 82,
    });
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
    void startStream(controller, 41, 91, 61);

    const stopPromise = controller.stopRun();
    controller.detach(firstAttachment);
    controller.attach();
    void startStream(controller, 42, 92, 82);

    vi.mocked(state.setMessages).mockClear();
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
    expect(state.setMessages).not.toHaveBeenCalled();
  });

  it("moves a hung Stop request to retryable recovery after its deadline", async () => {
    vi.useFakeTimers();
    try {
      mockStopRun.mockReturnValue(new Promise(() => undefined));
      mockGetConversation.mockRejectedValue(new Error("Reload failed"));
      const { controller } = createController();
      controller.attach();
      void startStream(controller, 41, 91, 61);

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
        void startStream(controller, 41, 91, 61);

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
    let rejectStream!: (reason: Error) => void;
    mockStream.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectStream = reject;
        }),
    );
    const pending = startStream(controller);
    const { signal } = latestStream();
    vi.mocked(state.setMessages).mockClear();

    const stopPromise = controller.stopRun();
    expect(mockStopRun).toHaveBeenCalledWith(41, 91);
    expect(controller.getSnapshot().phase).toBe("stopping");
    expect(signal.aborted).toBe(true);
    rejectStream(new Error("aborted"));
    await pending;
    expect(controller.getSnapshot().phase).toBe("stopping");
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
