import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCreateConversation,
  mockGetConversation,
  mockPollConversation,
  mockResumeStream,
  mockReportTelemetry,
  mockRequestRecovery,
  mockSaveLatestWorkoutDraft,
  mockStopRun,
  mockStreamMessage,
  mockShowErrorToast,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockCreateConversation: vi.fn(),
  mockGetConversation: vi.fn(),
  mockPollConversation: vi.fn(),
  mockResumeStream: vi.fn(),
  mockReportTelemetry: vi.fn(),
  mockRequestRecovery: vi.fn(),
  mockSaveLatestWorkoutDraft: vi.fn(),
  mockStopRun: vi.fn(),
  mockStreamMessage: vi.fn(),
  mockShowErrorToast: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock(import("@/features/chat/api/ai-chat"), async (importOriginal) => ({
  ...(await importOriginal()),
  createAIChatConversation: mockCreateConversation,
  getAIChatConversation: mockGetConversation,
  pollAIChatConversationUntilSettled: mockPollConversation,
  resumeAIChatMessageStream: mockResumeStream,
  reportAIChatTelemetry: mockReportTelemetry,
  requestAIChatMessageRecovery: mockRequestRecovery,
  saveAIChatLatestWorkoutDraft: mockSaveLatestWorkoutDraft,
  stopAIChatRun: mockStopRun,
  streamAIChatMessage: mockStreamMessage,
}));

vi.mock("@/lib/errors", () => ({
  getErrorMessage: (
    error: unknown,
    fallback = "An unexpected error occurred",
  ) => (error instanceof Error ? error.message : fallback),
  showErrorToast: mockShowErrorToast,
}));

vi.mock("sonner", () => ({
  toast: {
    success: mockToastSuccess,
  },
}));

import { useAIChatSession } from "@/features/chat/hooks/use-ai-chat-session";
import type {
  AIChatStreamDeltaEvent,
  AIChatStreamDoneEvent,
  AIChatStreamErrorEvent,
  AIChatStreamStartEvent,
} from "@/features/chat/api/ai-chat";

type ResumeStreamHandlers = {
  onStart?: (event: AIChatStreamStartEvent) => void;
  onDelta?: (event: AIChatStreamDeltaEvent) => void;
  onDone?: (event: AIChatStreamDoneEvent) => void;
  onErrorEvent?: (event: AIChatStreamErrorEvent) => void;
};

function conversationDetail(
  messages: Array<Record<string, unknown>>,
  activeRun?: Record<string, unknown>,
) {
  return {
    conversation: {
      id: 41,
      created_at: "2026-03-26T17:00:00Z",
      updated_at: "2026-03-26T17:00:00Z",
    },
    messages,
    active_run: activeRun,
  };
}

function renderSession(conversationId: number | null = 41) {
  return renderHook(
    ({ id }) =>
      useAIChatSession({
        conversationId: id,
        initialPrompt: "",
        onPromptChange: vi.fn(),
        onPromptStarted: vi.fn(),
        onNewConversationCreated: vi.fn(),
        onConversationCreated: vi.fn().mockResolvedValue(undefined),
      }),
    {
      initialProps: { id: conversationId },
    },
  );
}

describe("useAIChatSession", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockCreateConversation.mockReset();
    mockGetConversation.mockReset();
    mockPollConversation.mockReset();
    mockResumeStream.mockReset();
    mockReportTelemetry.mockReset();
    mockRequestRecovery.mockReset();
    mockSaveLatestWorkoutDraft.mockReset();
    mockStopRun.mockReset();
    mockStreamMessage.mockReset();
    mockShowErrorToast.mockReset();
    mockToastSuccess.mockReset();
    mockReportTelemetry.mockResolvedValue(undefined);
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockRequestRecovery.mockResolvedValue({
      conversation_id: 41,
      run_id: 61,
      status: "queued",
    });
  });

  it("keeps a late workout save from replacing a different conversation or ending its save", async () => {
    const draft = {
      date: "2026-03-26T17:00:00Z",
      exercises: [{ name: "Row", sets: [{ reps: 10, setType: "working" }] }],
    };
    const first = {
      ...conversationDetail([]).conversation,
      latest_workout_draft: draft,
    };
    const second = { ...first, id: 42 };
    mockGetConversation
      .mockResolvedValueOnce({ conversation: first, messages: [] })
      .mockResolvedValueOnce({ conversation: second, messages: [] });
    const firstSave = Promise.withResolvers<typeof first>();
    const secondSave = Promise.withResolvers<typeof second>();
    mockSaveLatestWorkoutDraft
      .mockReturnValueOnce(firstSave.promise)
      .mockReturnValueOnce(secondSave.promise);

    const { result, rerender } = renderSession();
    await waitFor(() => expect(result.current.conversation?.id).toBe(41));
    let savingFirst: Promise<void> | undefined;
    act(() => {
      savingFirst = result.current.saveLatestWorkoutDraft();
    });
    expect(result.current.isSavingWorkoutDraft).toBe(true);

    rerender({ id: 42 });
    await waitFor(() => expect(result.current.conversation?.id).toBe(42));
    expect(result.current.isSavingWorkoutDraft).toBe(false);
    let savingSecond: Promise<void> | undefined;
    act(() => {
      savingSecond = result.current.saveLatestWorkoutDraft();
    });

    await act(async () => {
      firstSave.resolve(first);
      await savingFirst;
    });
    expect(result.current.conversation?.id).toBe(42);
    expect(result.current.isSavingWorkoutDraft).toBe(true);

    await act(async () => {
      secondSave.reject(new Error("Could not save"));
      await savingSecond;
    });
    expect(result.current.isSavingWorkoutDraft).toBe(false);
    expect(result.current.loadError).toBeNull();
    expect(result.current.conversation).toEqual(second);
  });

  it.each(["detail first", "save first"] as const)(
    "reconciles a pending workout save when returning to the original chat (%s)",
    async (order) => {
      const original = {
        ...conversationDetail([]).conversation,
        latest_workout_draft: {
          date: "2026-03-26T17:00:00Z",
          exercises: [
            { name: "Row", sets: [{ reps: 10, setType: "working" }] },
          ],
        },
        latest_workout_draft_status: { source_run_id: 91, is_saved: false },
      };
      const saved = {
        ...original,
        latest_workout_draft_status: {
          source_run_id: 91,
          is_saved: true,
          saved_workout_id: 57,
        },
      };
      const save = Promise.withResolvers<typeof saved>();
      const reload =
        Promise.withResolvers<ReturnType<typeof conversationDetail>>();
      mockSaveLatestWorkoutDraft.mockReturnValueOnce(save.promise);
      mockGetConversation
        .mockResolvedValueOnce({ conversation: original, messages: [] })
        .mockReturnValueOnce(reload.promise);

      const { result, rerender } = renderSession();
      await waitFor(() => expect(result.current.conversation?.id).toBe(41));
      let saving: Promise<void> | undefined;
      act(() => {
        saving = result.current.saveLatestWorkoutDraft();
      });
      rerender({ id: null });
      expect(result.current.conversation).toBeNull();
      rerender({ id: 41 });
      expect(result.current.isLoadingConversation).toBe(true);

      const finishReload = () =>
        act(async () => {
          reload.resolve({ ...conversationDetail([]), conversation: original });
          await reload.promise;
        });
      const finishSave = () =>
        act(async () => {
          save.resolve(saved);
          await saving;
        });

      if (order === "detail first") {
        await finishReload();
        expect(result.current.isSavingWorkoutDraft).toBe(true);
        await finishSave();
      } else {
        await finishSave();
        expect(result.current.isLoadingConversation).toBe(true);
        await finishReload();
      }
      expect(result.current.isSavingWorkoutDraft).toBe(false);
      expect(
        result.current.conversation?.latest_workout_draft_status
          ?.saved_workout_id,
      ).toBe(57);
    },
  );

  it("creates optimistic user and assistant messages, then completes from a done stream event", async () => {
    mockGetConversation
      .mockResolvedValueOnce(conversationDetail([]))
      .mockResolvedValueOnce(
        conversationDetail([
          {
            id: 71,
            conversation_id: 41,
            role: "user",
            content: "hello",
            status: "completed",
            created_at: "2026-03-26T17:00:01Z",
            updated_at: "2026-03-26T17:00:01Z",
            completed_at: "2026-03-26T17:00:01Z",
          },
          {
            id: 72,
            conversation_id: 41,
            role: "assistant",
            content: "Completed answer",
            status: "completed",
            created_at: "2026-03-26T17:00:01Z",
            updated_at: "2026-03-26T17:00:02Z",
            completed_at: "2026-03-26T17:00:02Z",
          },
        ]),
      );
    mockStreamMessage.mockImplementation(
      async (
        _conversationId: number,
        _prompt: string,
        options?: {
          onStart?: (event: Record<string, unknown>) => void;
          onDelta?: (event: Record<string, unknown>) => void;
          onDone?: (event: Record<string, unknown>) => void;
        },
      ) => {
        options?.onStart?.({ type: "start", message_id: 72, sequence: 1 });
        options?.onDelta?.({ type: "delta", delta: "Partial ", sequence: 2 });
        options?.onDone?.({
          type: "done",
          message_id: 72,
          text: "Completed answer",
          sequence: 3,
        });

        return {
          doneEvent: {
            type: "done",
            message_id: 72,
            text: "Completed answer",
          },
          endedWithError: false,
        };
      },
    );

    const { result } = renderSession();

    await waitFor(() => {
      expect(result.current.isLoadingConversation).toBe(false);
    });

    act(() => {
      result.current.setPrompt("hello");
    });
    await act(async () => {
      await result.current.submitPrompt();
    });

    expect(result.current.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "user",
          content: "hello",
          status: "completed",
        }),
        expect.objectContaining({
          id: 72,
          role: "assistant",
          content: "Completed answer",
          status: "completed",
        }),
      ]),
    );
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "stream",
      outcome: "completed",
      stage: "terminal",
    });
  });

  it.each(["disconnect", "SSE error"] as const)(
    "keeps submitted partial output uncertain after %s and failed persistence",
    async (failure) => {
      mockGetConversation
        .mockResolvedValueOnce(conversationDetail([]))
        .mockRejectedValue(new Error("Recovery unavailable"));
      mockPollConversation.mockRejectedValue(new Error("Recovery unavailable"));
      mockStreamMessage.mockImplementation(
        async (
          _id: number,
          _prompt: string,
          handlers: ResumeStreamHandlers,
        ) => {
          handlers.onStart?.({
            type: "start",
            run_id: 91,
            message_id: 61,
            sequence: 1,
          });
          handlers.onDelta?.({
            type: "delta",
            message_id: 61,
            delta: "submitted partial",
            sequence: 2,
          });
          if (failure === "disconnect")
            throw new Error("Transport disconnected");
          const event = {
            type: "error" as const,
            message: "Stream error",
            sequence: 3,
          };
          handlers.onErrorEvent?.(event);
          return { doneEvent: event, endedWithError: true };
        },
      );
      const { result } = renderSession();
      await waitFor(() =>
        expect(result.current.isLoadingConversation).toBe(false),
      );

      await act(async () => {
        await result.current.submitPromptValue("hello");
      });

      expect(result.current.messages.at(-1)).toEqual(
        expect.objectContaining({
          id: 61,
          content: "submitted partial",
          status: "streaming",
        }),
      );
      expect(result.current.messages.at(-1)?.error_message).toBeUndefined();
      expect(result.current.loadError).toBe("Recovery unavailable");
      expect(result.current.isSubmitting).toBe(failure === "disconnect");
      expect(result.current.canStop).toBe(failure === "disconnect");
    },
  );

  it("retains the submitted run for Stop after recovery times out, then releases it on settlement", async () => {
    mockPollConversation.mockRejectedValue(
      new Error(
        "AI chat recovery timed out while waiting for persisted conversation state",
      ),
    );
    mockStreamMessage.mockImplementation(
      async (_id, _prompt, handlers: ResumeStreamHandlers) => {
        handlers.onStart?.({
          type: "start",
          run_id: 91,
          message_id: 61,
          sequence: 1,
        });
        handlers.onDelta?.({
          type: "delta",
          message_id: 61,
          delta: "partial",
          sequence: 2,
        });
        throw new Error("Disconnected");
      },
    );
    mockStopRun.mockResolvedValue({
      status: "stopped",
      message: { id: 61, status: "stopped" },
    });
    const { result } = renderSession();
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false),
    );
    await act(async () => {
      await result.current.submitPromptValue("hello");
    });
    expect(result.current.canStop).toBe(true);
    expect(result.current.isSubmitting).toBe(true);
    expect(result.current.messages.at(-1)).toEqual(
      expect.objectContaining({
        id: 61,
        content: "partial",
        status: "streaming",
      }),
    );
    await act(async () => {
      await result.current.submitPromptValue("duplicate");
    });
    expect(mockStreamMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.stopRun();
    });
    expect(mockStopRun).toHaveBeenCalledWith(41, 91);
    expect(result.current.canStop).toBe(false);
    expect(result.current.isSubmitting).toBe(false);
  });

  it("preserves the first prompt while navigating to its newly created conversation", async () => {
    mockCreateConversation.mockResolvedValue({
      id: 41,
      created_at: "2026-03-26T17:00:00Z",
      updated_at: "2026-03-26T17:00:00Z",
    });
    mockGetConversation.mockResolvedValue(
      conversationDetail([
        {
          id: 71,
          conversation_id: 41,
          role: "user",
          content: "first prompt",
          status: "completed",
          created_at: "2026-03-26T17:00:01Z",
          updated_at: "2026-03-26T17:00:01Z",
          completed_at: "2026-03-26T17:00:01Z",
        },
        {
          id: 72,
          conversation_id: 41,
          role: "assistant",
          content: "First answer",
          status: "completed",
          created_at: "2026-03-26T17:00:01Z",
          updated_at: "2026-03-26T17:00:02Z",
          completed_at: "2026-03-26T17:00:02Z",
        },
      ]),
    );
    mockStreamMessage.mockImplementation(
      async (
        _conversationId: number,
        _prompt: string,
        options?: {
          onStart?: (event: Record<string, unknown>) => void;
          onDelta?: (event: Record<string, unknown>) => void;
          onDone?: (event: Record<string, unknown>) => void;
        },
      ) => {
        options?.onStart?.({
          type: "start",
          run_id: 91,
          message_id: 72,
          sequence: 1,
        });
        options?.onDelta?.({
          type: "delta",
          run_id: 91,
          message_id: 72,
          delta: "First answer",
          sequence: 2,
        });
        options?.onDone?.({
          type: "done",
          run_id: 91,
          message_id: 72,
          text: "First answer",
          sequence: 3,
        });
        return { doneEvent: null, endedWithError: false };
      },
    );

    let finishNavigation: (() => void) | undefined;
    const onConversationCreated = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishNavigation = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ id }) =>
        useAIChatSession({
          conversationId: id,
          initialPrompt: "",
          onPromptChange: vi.fn(),
          onPromptStarted: vi.fn(),
          onNewConversationCreated: vi.fn(),
          onConversationCreated,
        }),
      { initialProps: { id: null as number | null } },
    );
    act(() => {
      result.current.setPrompt("first prompt");
    });
    let submitPromise: Promise<void> | undefined;
    act(() => {
      submitPromise = result.current.submitPrompt();
    });
    await waitFor(() => {
      expect(onConversationCreated).toHaveBeenCalledWith(41);
    });
    rerender({ id: 41 });
    await act(async () => {
      finishNavigation?.();
      await submitPromise;
    });

    expect(mockStreamMessage).toHaveBeenCalledWith(
      41,
      "first prompt",
      expect.any(Object),
    );
    expect(result.current.messages).toEqual([
      expect.objectContaining({
        role: "user",
        content: "first prompt",
        status: "completed",
      }),
      expect.objectContaining({
        role: "assistant",
        content: "First answer",
        status: "completed",
      }),
    ]);
  });

  it("invalidates a new-conversation submit when navigation targets another conversation", async () => {
    mockCreateConversation.mockResolvedValue({
      id: 41,
      created_at: "2026-03-26T17:00:00Z",
      updated_at: "2026-03-26T17:00:00Z",
    });
    let finishNavigation: (() => void) | undefined;
    const onConversationCreated = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishNavigation = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ id }) =>
        useAIChatSession({
          conversationId: id,
          initialPrompt: "",
          onPromptChange: vi.fn(),
          onPromptStarted: vi.fn(),
          onNewConversationCreated: vi.fn(),
          onConversationCreated,
        }),
      { initialProps: { id: null as number | null } },
    );
    act(() => {
      result.current.setPrompt("stale prompt");
    });
    let submitPromise: Promise<void> | undefined;
    act(() => {
      submitPromise = result.current.submitPrompt();
    });
    await waitFor(() => {
      expect(onConversationCreated).toHaveBeenCalledWith(41);
    });
    rerender({ id: 42 });
    await act(async () => {
      finishNavigation?.();
      await submitPromise;
    });

    expect(mockStreamMessage).not.toHaveBeenCalled();
    expect(result.current.isSubmitting).toBe(false);
  });

  it("does not let an old terminal refresh overwrite a newly submitted stream", async () => {
    let resolveOldRefresh:
      | ((value: ReturnType<typeof conversationDetail>) => void)
      | undefined;
    let resolveNewStream:
      | ((value: { doneEvent: null; endedWithError: false }) => void)
      | undefined;
    mockGetConversation
      .mockResolvedValueOnce(conversationDetail([]))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldRefresh = resolve;
          }),
      );
    mockStreamMessage
      .mockImplementationOnce(async (_conversationId, _prompt, options) => {
        options?.onStart?.({ type: "start", run_id: 91, message_id: 71 });
        options?.onDone?.({
          type: "done",
          run_id: 91,
          message_id: 71,
          text: "First answer",
        });
        return { doneEvent: null, endedWithError: false };
      })
      .mockImplementationOnce((_conversationId, _prompt, options) => {
        options?.onStart?.({ type: "start", run_id: 92, message_id: 72 });
        options?.onDelta?.({
          type: "delta",
          run_id: 92,
          message_id: 72,
          delta: "New partial",
        });
        return new Promise((resolve) => {
          resolveNewStream = resolve;
        });
      });

    const { result } = renderSession();
    await waitFor(() => {
      expect(result.current.isLoadingConversation).toBe(false);
    });

    act(() => {
      result.current.setPrompt("first prompt");
    });
    let firstSubmit: Promise<void> | undefined;
    act(() => {
      firstSubmit = result.current.submitPrompt();
    });
    await waitFor(() => {
      expect(mockGetConversation).toHaveBeenCalledTimes(2);
      expect(result.current.isSubmitting).toBe(false);
    });

    act(() => {
      result.current.setPrompt("second prompt");
    });
    let secondSubmit: Promise<void> | undefined;
    act(() => {
      secondSubmit = result.current.submitPrompt();
    });
    await waitFor(() => {
      expect(result.current.messages.at(-1)).toEqual(
        expect.objectContaining({
          id: 72,
          content: "New partial",
          status: "streaming",
        }),
      );
    });

    await act(async () => {
      resolveOldRefresh?.(
        conversationDetail([
          {
            id: 71,
            conversation_id: 41,
            role: "assistant",
            content: "Stale first answer",
            status: "completed",
            created_at: "2026-03-26T17:00:01Z",
            updated_at: "2026-03-26T17:00:02Z",
            completed_at: "2026-03-26T17:00:02Z",
          },
        ]),
      );
      await firstSubmit;
    });

    expect(result.current.isSubmitting).toBe(true);
    expect(result.current.messages.at(-1)).toEqual(
      expect.objectContaining({
        id: 72,
        content: "New partial",
        status: "streaming",
      }),
    );
    expect(result.current.messages).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content: "Stale first answer" }),
      ]),
    );

    await act(async () => {
      resolveNewStream?.({ doneEvent: null, endedWithError: false });
      await secondSubmit;
    });
  });

  it("treats a persisted stopped response as successful recovery", async () => {
    mockStreamMessage.mockRejectedValue(
      new Error("AI chat stream ended before a terminal event"),
    );
    mockPollConversation.mockResolvedValue(
      conversationDetail([
        {
          id: 71,
          conversation_id: 41,
          role: "user",
          content: "hello",
          status: "completed",
          created_at: "2026-03-26T17:00:01Z",
          updated_at: "2026-03-26T17:00:01Z",
          completed_at: "2026-03-26T17:00:01Z",
        },
        {
          id: 72,
          conversation_id: 41,
          role: "assistant",
          content: "Partial answer",
          status: "stopped",
          created_at: "2026-03-26T17:00:01Z",
          updated_at: "2026-03-26T17:00:02Z",
          completed_at: "2026-03-26T17:00:02Z",
        },
      ]),
    );
    const { result } = renderSession();

    await waitFor(() => {
      expect(result.current.isLoadingConversation).toBe(false);
    });

    act(() => {
      result.current.setPrompt("hello");
    });
    await act(async () => {
      await result.current.submitPrompt();
    });

    expect(result.current.messages.at(-1)).toEqual(
      expect.objectContaining({
        content: "Partial answer",
        status: "stopped",
      }),
    );
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "recovery",
      outcome: "recovered_completed",
    });
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "ux",
      outcome: "failure_toast_suppressed_due_to_successful_recovery",
    });
  });

  it("immediately hides typing, stays busy, and disables duplicate Stop", async () => {
    let resumeSignal: AbortSignal | undefined;
    let resolveStop!: (value: Record<string, unknown>) => void;
    mockGetConversation.mockResolvedValue(
      conversationDetail(
        [
          {
            id: 61,
            conversation_id: 41,
            role: "assistant",
            content: "partial",
            status: "streaming",
            created_at: "2026-03-26T17:00:00Z",
            updated_at: "2026-03-26T17:00:01Z",
          },
        ],
        {
          id: 91,
          assistant_message_id: 61,
          status: "streaming",
          latest_sequence: 1,
        },
      ),
    );
    mockResumeStream.mockImplementation(
      (
        _conversationId: number,
        _runId: number,
        _afterSequence: number,
        handlers: { signal?: AbortSignal },
      ) => {
        resumeSignal = handlers.signal;
        return new Promise(() => undefined);
      },
    );
    mockStopRun.mockReturnValue(
      new Promise((resolve) => {
        resolveStop = resolve;
      }),
    );

    const { result } = renderSession();
    await waitFor(() => {
      expect(result.current.canStop).toBe(true);
    });

    let stopPromise: Promise<void> | undefined;
    act(() => {
      stopPromise = result.current.stopRun();
    });

    expect(mockStopRun).toHaveBeenCalledWith(41, 91);
    expect(resumeSignal?.aborted).toBe(true);
    expect(result.current.isSubmitting).toBe(true);
    expect(result.current.canStop).toBe(false);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({ status: "stopped", content: "partial" }),
    );

    await act(async () => {
      await result.current.stopRun();
    });
    expect(mockStopRun).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStop({
        conversation_id: 41,
        run_id: 91,
        message_id: 61,
        status: "stopped",
        text: "authoritative partial",
        sequence: 2,
      });
      await stopPromise;
    });

    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({
        status: "stopped",
        content: "authoritative partial",
      }),
    );
  });

  it.each(["completed", "failed"] as const)(
    "releases a hung active request when Stop reports an already %s run",
    async (status) => {
      mockGetConversation
        .mockResolvedValueOnce(
          conversationDetail([], {
            id: 91,
            assistant_message_id: 61,
            status: "streaming",
            latest_sequence: 1,
          }),
        )
        .mockResolvedValueOnce(
          conversationDetail([
            {
              id: 61,
              conversation_id: 41,
              role: "assistant",
              content: `${status} response`,
              status,
              created_at: "2026-03-26T17:00:00Z",
              updated_at: "2026-03-26T17:00:02Z",
              completed_at: "2026-03-26T17:00:02Z",
            },
          ]),
        );
      mockResumeStream.mockImplementation(() => new Promise(() => undefined));
      mockStopRun.mockResolvedValue({
        conversation_id: 41,
        run_id: 91,
        message_id: 61,
        status,
        text: `${status} response`,
        sequence: 2,
      });

      const { result } = renderSession();

      await waitFor(() => {
        expect(result.current.canStop).toBe(true);
      });

      await act(async () => {
        await result.current.stopRun();
      });

      expect(result.current.isSubmitting).toBe(false);
      expect(result.current.canStop).toBe(false);
      expect(result.current.messages).toEqual([
        expect.objectContaining({
          id: 61,
          content: `${status} response`,
          status,
        }),
      ]);
    },
  );

  it("falls back to a terminal Stop response when its reload fails", async () => {
    const reloadError = new Error("Terminal reload failed");
    mockGetConversation
      .mockResolvedValueOnce(
        conversationDetail(
          [
            {
              id: 61,
              conversation_id: 41,
              role: "assistant",
              content: "partial",
              status: "streaming",
              created_at: "2026-03-26T17:00:00Z",
              updated_at: "2026-03-26T17:00:01Z",
            },
          ],
          {
            id: 91,
            assistant_message_id: 61,
            status: "streaming",
            latest_sequence: 1,
          },
        ),
      )
      .mockRejectedValueOnce(reloadError);
    mockResumeStream.mockImplementation(() => new Promise(() => undefined));
    mockStopRun.mockResolvedValue({
      conversation_id: 41,
      run_id: 91,
      message_id: 61,
      status: "completed",
      text: "completed while Stop raced",
      sequence: 2,
    });

    const { result } = renderSession();
    await waitFor(() => expect(result.current.canStop).toBe(true));

    await act(async () => {
      await result.current.stopRun();
    });

    expect(result.current.loadError).toBe(reloadError.message);
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.canStop).toBe(false);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({
        status: "completed",
        content: "completed while Stop raced",
      }),
    );
  });

  it("keeps a replacement run stoppable after ordinary resume completes", async () => {
    const message = {
      id: 61,
      conversation_id: 41,
      role: "assistant",
      content: "old partial",
      status: "streaming",
      created_at: "2026-03-26T17:00:00Z",
      updated_at: "2026-03-26T17:00:01Z",
    };
    mockGetConversation
      .mockResolvedValueOnce(
        conversationDetail([message], {
          id: 91,
          assistant_message_id: 61,
          status: "streaming",
          latest_sequence: 1,
        }),
      )
      .mockResolvedValueOnce(
        conversationDetail(
          [{ ...message, id: 82, content: "replacement partial" }],
          {
            id: 92,
            assistant_message_id: 82,
            status: "streaming",
            latest_sequence: 1,
          },
        ),
      );
    mockResumeStream
      .mockResolvedValueOnce({
        doneEvent: {
          type: "done",
          message_id: 61,
          status: "completed",
          text: "old run completed",
        },
        endedWithError: false,
      })
      .mockImplementationOnce(
        (
          _conversationId: number,
          _runId: number,
          _afterSequence: number,
          handlers: { signal?: AbortSignal },
        ) =>
          new Promise((_resolve, reject) => {
            handlers.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      );
    mockStopRun.mockResolvedValue({
      conversation_id: 41,
      run_id: 92,
      message_id: 82,
      status: "stopped",
      text: "replacement partial",
      sequence: 2,
    });

    const { result } = renderSession();
    await waitFor(() => expect(mockResumeStream).toHaveBeenCalledTimes(2));
    expect(result.current.isSubmitting).toBe(true);
    expect(result.current.canStop).toBe(true);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({ id: 82, content: "replacement partial" }),
    );

    await act(async () => {
      await result.current.stopRun();
    });
    expect(mockStopRun).toHaveBeenCalledWith(41, 92);
    expect(result.current.canStop).toBe(false);
    expect(result.current.isSubmitting).toBe(false);
  });

  it("keeps an orphaned stream busy and Stop-retryable when terminal reconciliation times out", async () => {
    const streamingMessage = {
      id: 61,
      conversation_id: 41,
      role: "assistant",
      content: "partial",
      status: "streaming",
      created_at: "2026-03-26T17:00:00Z",
      updated_at: "2026-03-26T17:00:01Z",
    };
    mockGetConversation
      .mockResolvedValueOnce(
        conversationDetail([streamingMessage], {
          id: 91,
          assistant_message_id: 61,
          status: "streaming",
          latest_sequence: 1,
        }),
      )
      .mockResolvedValueOnce(conversationDetail([streamingMessage]));
    mockResumeStream.mockImplementation(
      (
        _conversationId: number,
        _runId: number,
        _afterSequence: number,
        handlers: { signal?: AbortSignal },
      ) =>
        new Promise((_resolve, reject) => {
          handlers.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    mockPollConversation.mockRejectedValue(
      new Error(
        "AI chat recovery timed out while waiting for persisted conversation state",
      ),
    );
    mockStopRun.mockResolvedValue({
      conversation_id: 41,
      run_id: 91,
      message_id: 61,
      status: "failed",
      text: "old run failed",
      sequence: 2,
    });

    const { result } = renderSession();
    await waitFor(() => expect(result.current.canStop).toBe(true));

    await act(async () => {
      await result.current.stopRun();
    });

    expect(result.current.isSubmitting).toBe(true);
    expect(result.current.canStop).toBe(true);
    expect(mockStopRun).toHaveBeenCalledWith(41, 91);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({ status: "streaming", content: "partial" }),
    );
  });

  it("adopts a different active run after Stop failure and targets retries to it", async () => {
    const firstDetail = conversationDetail(
      [
        {
          id: 61,
          conversation_id: 41,
          role: "assistant",
          content: "old partial",
          status: "streaming",
          created_at: "2026-03-26T17:00:00Z",
          updated_at: "2026-03-26T17:00:01Z",
        },
      ],
      {
        id: 91,
        assistant_message_id: 61,
        status: "streaming",
        latest_sequence: 1,
      },
    );
    const replacementDetail = conversationDetail(
      [
        {
          id: 82,
          conversation_id: 41,
          role: "assistant",
          content: "new partial",
          status: "streaming",
          created_at: "2026-03-26T17:01:00Z",
          updated_at: "2026-03-26T17:01:01Z",
        },
      ],
      {
        id: 92,
        assistant_message_id: 82,
        status: "streaming",
        latest_sequence: 1,
      },
    );
    mockGetConversation
      .mockResolvedValueOnce(firstDetail)
      .mockResolvedValueOnce(replacementDetail)
      .mockResolvedValueOnce(
        conversationDetail([
          {
            ...replacementDetail.messages[0],
            status: "stopped",
            content: "new authoritative partial",
          },
        ]),
      );
    mockResumeStream.mockImplementation(
      (
        _conversationId: number,
        _runId: number,
        _afterSequence: number,
        handlers: { signal?: AbortSignal },
      ) =>
        new Promise((_resolve, reject) => {
          handlers.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    mockStopRun
      .mockRejectedValueOnce(new Error("Old Stop failed"))
      .mockResolvedValueOnce({
        conversation_id: 41,
        run_id: 92,
        message_id: 82,
        status: "stopped",
        text: "new authoritative partial",
        sequence: 2,
      });

    const { result } = renderSession();
    await waitFor(() => expect(result.current.canStop).toBe(true));

    let firstStop: Promise<void> | undefined;
    act(() => {
      firstStop = result.current.stopRun();
    });
    await waitFor(() => {
      expect(mockResumeStream).toHaveBeenCalledTimes(2);
      expect(result.current.canStop).toBe(true);
      expect(result.current.messages[0]?.id).toBe(82);
    });

    await act(async () => {
      await result.current.stopRun();
      await firstStop;
    });

    expect(mockStopRun).toHaveBeenNthCalledWith(1, 41, 91);
    expect(mockStopRun).toHaveBeenNthCalledWith(2, 41, 92);
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({
        id: 82,
        status: "stopped",
        content: "new authoritative partial",
      }),
    );
  });

  it("ignores a rejected Stop request after navigating to a different active run", async () => {
    let rejectStop: ((reason?: unknown) => void) | undefined;
    mockStopRun.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectStop = reject;
        }),
    );
    mockGetConversation
      .mockResolvedValueOnce(
        conversationDetail([], {
          id: 91,
          assistant_message_id: 61,
          status: "streaming",
          latest_sequence: 1,
        }),
      )
      .mockResolvedValueOnce({
        ...conversationDetail(
          [
            {
              id: 82,
              conversation_id: 42,
              role: "assistant",
              content: "new response",
              status: "streaming",
              created_at: "2026-03-26T17:01:00Z",
              updated_at: "2026-03-26T17:01:01Z",
            },
          ],
          {
            id: 92,
            assistant_message_id: 82,
            status: "streaming",
            latest_sequence: 1,
          },
        ),
        conversation: {
          id: 42,
          created_at: "2026-03-26T17:01:00Z",
          updated_at: "2026-03-26T17:01:00Z",
        },
      });
    mockResumeStream.mockImplementation(() => new Promise(() => undefined));

    const { result, rerender } = renderSession();

    await waitFor(() => {
      expect(result.current.canStop).toBe(true);
    });

    let stopPromise: Promise<void> | undefined;
    act(() => {
      stopPromise = result.current.stopRun();
    });

    rerender({ id: 42 });
    await waitFor(() => {
      expect(result.current.canStop).toBe(true);
      expect(result.current.isSubmitting).toBe(true);
    });

    await act(async () => {
      rejectStop?.(new Error("old Stop request failed"));
      await stopPromise;
    });

    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(result.current.isSubmitting).toBe(true);
  });
});
