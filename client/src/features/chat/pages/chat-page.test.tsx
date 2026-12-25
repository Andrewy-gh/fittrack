import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatRouteComponent,
  conversationDetail,
  deferredPromise,
  getRenderedChatDraftStore,
  mockCreateConversation,
  mockDeleteConversation,
  mockGetConversation,
  mockListConversations,
  mockNavigate,
  mockPollConversation,
  mockReportTelemetry,
  mockRequestRecovery,
  mockSearch,
  mockShowErrorToast,
  mockStopRun,
  mockToastError,
  mockStreamMessage,
  resetChatRouteMocks,
} from "../test/chat-page-test-utils";

HTMLElement.prototype.setPointerCapture ??= () => {};

describe("ChatRouteComponent", () => {
  beforeEach(resetChatRouteMocks);

  it("formats Luna's saved replies without interpreting the user's Markdown", async () => {
    const timestamp = "2026-03-26T17:00:01Z";
    const message = {
      conversation_id: 41,
      status: "completed",
      created_at: timestamp,
      updated_at: timestamp,
      completed_at: timestamp,
    } as const;
    mockGetConversation.mockResolvedValue(
      conversationDetail([
        {
          ...message,
          id: 71,
          role: "user",
          content: "Compare **recent sessions**",
        },
        {
          ...message,
          id: 72,
          role: "assistant",
          content: [
            "Recent sessions look **mixed**.",
            "",
            "- **Incline press:** Heavier with similar reps.",
            "- Bench is *steady*.",
            "",
            "<button>Not an app control</button>",
            "",
            "![Remote image](https://example.invalid/image.png)",
            "",
            "[Reference](https://example.invalid/reference) and [Blocked destination](data:text/plain,blocked).",
          ].join("\n"),
        },
      ]),
    );

    // Flush the saved conversation and its lazy renderer before checking markup.
    await act(async () => {
      render(<ChatRouteComponent />);
    });
    await act(() => vi.dynamicImportSettled());

    expect(
      await screen.findByText("Compare **recent sessions**"),
    ).toBeVisible();
    expect(
      await screen.findByText("mixed", { selector: "strong" }),
    ).toBeVisible();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      screen.getByText("Incline press:", { selector: "strong" }),
    ).toBeVisible();
    expect(screen.getByRole("emphasis")).toHaveTextContent("steady");
    expect(
      screen.queryByRole("button", { name: "Not an app control" }),
    ).toBeNull();
    expect(screen.queryByRole("img", { name: "Remote image" })).toBeNull();
    expect(screen.getByRole("link", { name: "Reference" })).toHaveAttribute(
      "href",
      "https://example.invalid/reference",
    );
    expect(screen.getByText("Blocked destination")).not.toHaveAttribute(
      "href",
      "data:text/plain,blocked",
    );
  });

  it("deletes an inactive chat only after confirmation and refreshes history", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockListConversations
      .mockResolvedValueOnce([
        {
          id: 41,
          title: "Current plan",
          created_at: "2026-06-25T17:00:00Z",
          updated_at: "2026-06-25T17:05:00Z",
        },
        {
          id: 72,
          title: "Leg day plan",
          created_at: "2026-06-24T17:00:00Z",
          updated_at: "2026-06-24T17:05:00Z",
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 41,
          title: "Current plan",
          created_at: "2026-06-25T17:00:00Z",
          updated_at: "2026-06-25T17:05:00Z",
        },
      ]);

    render(<ChatRouteComponent />);

    await screen.findByText("Leg day plan");
    await user.click(screen.getByRole("button", { name: "Open chat history" }));
    const drawer = await screen.findByRole("dialog", { name: "Chat history" });
    await user.click(
      within(drawer).getByRole("button", {
        name: "More options for Leg day plan",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    expect(mockDeleteConversation).not.toHaveBeenCalled();
    expect(screen.getByText(/Delete “Leg day plan”/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete chat" }));

    await waitFor(() =>
      expect(mockDeleteConversation).toHaveBeenCalledWith(72),
    );
    expect(within(drawer).getByText("Current plan")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(drawer).queryByText("Leg day plan"),
      ).not.toBeInTheDocument(),
    );
    expect(drawer).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockStopRun).not.toHaveBeenCalled();
  });

  it("keeps a chat when deletion conflicts with an active response", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockListConversations.mockResolvedValue([
      {
        id: 72,
        title: "Streaming plan",
        created_at: "2026-06-24T17:00:00Z",
        updated_at: "2026-06-24T17:05:00Z",
      },
    ]);
    mockDeleteConversation.mockRejectedValue({
      status: 409,
      message: "conversation has an active run",
    });

    render(<ChatRouteComponent />);

    await user.click(
      await screen.findByRole("button", {
        name: "More options for Streaming plan",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await user.click(screen.getByRole("button", { name: "Delete chat" }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        "Stop the response before deleting this chat, then try again.",
      ),
    );
    expect(screen.getByText("Streaming plan")).toBeInTheDocument();
    expect(mockListConversations).toHaveBeenCalledTimes(1);
    expect(mockStopRun).not.toHaveBeenCalled();
  });

  it("clears the active chat draft and opens a blank new chat after deletion", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockListConversations
      .mockResolvedValueOnce([
        {
          id: 41,
          title: "Current plan",
          created_at: "2026-06-25T17:00:00Z",
          updated_at: "2026-06-25T17:05:00Z",
        },
      ])
      .mockResolvedValueOnce([]);

    render(<ChatRouteComponent />);
    await screen.findByText("Current plan");
    const store = getRenderedChatDraftStore();
    store.setDraft({ type: "conversation", conversationId: 41 }, "private");

    await user.click(screen.getByRole("button", { name: "Open chat history" }));
    const drawer = await screen.findByRole("dialog", { name: "Chat history" });
    await user.click(
      within(drawer).getByRole("button", {
        name: "More options for Current plan",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await user.click(screen.getByRole("button", { name: "Delete chat" }));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/chat",
        search: { createChat: true },
      }),
    );
    expect(store.getDraft({ type: "conversation", conversationId: 41 })).toBe(
      "",
    );
    expect(store.resolveMainDestination()).toEqual({ type: "new" });
    await waitFor(() => {
      expect(screen.queryByText("Current plan")).not.toBeInTheDocument();
      expect(drawer).toHaveAttribute("data-state", "closed");
    });
    expect(mockListConversations).toHaveBeenCalledTimes(2);
    expect(mockStopRun).not.toHaveBeenCalled();
  });

  it("quietly refreshes history when a deleted chat is already missing", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockListConversations
      .mockResolvedValueOnce([
        {
          id: 72,
          title: "Already gone",
          created_at: "2026-06-24T17:00:00Z",
          updated_at: "2026-06-24T17:05:00Z",
        },
      ])
      .mockResolvedValueOnce([]);
    mockDeleteConversation.mockRejectedValue({
      status: 404,
      message: "conversation not found",
    });

    render(<ChatRouteComponent />);

    await user.click(
      await screen.findByRole("button", {
        name: "More options for Already gone",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await user.click(screen.getByRole("button", { name: "Delete chat" }));

    await waitFor(() =>
      expect(screen.queryByText("Already gone")).not.toBeInTheDocument(),
    );
    expect(mockToastError).not.toHaveBeenCalled();
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockListConversations).toHaveBeenCalledTimes(2);
  });

  it("opens a blank draft without persisting a conversation from chat navigation", async () => {
    mockSearch.conversationId = undefined;
    mockSearch.createChat = true;
    mockListConversations.mockResolvedValue([
      {
        id: 72,
        title: "Leg day plan",
        created_at: "2026-06-25T17:00:00Z",
        updated_at: "2026-06-25T17:05:00Z",
        last_message_at: "2026-06-25T17:05:00Z",
      },
    ]);

    render(
      <StrictMode>
        <ChatRouteComponent />
      </StrictMode>,
    );

    expect(
      await screen.findByText("What should we train today?"),
    ).toBeInTheDocument();
    expect(mockCreateConversation).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalledWith(
      expect.objectContaining({
        search: { conversationId: "72" },
      }),
    );
    expect(
      screen.getByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toBeEnabled();
  });

  it("does not auto-open stale history after the signed-in user changes", async () => {
    mockSearch.conversationId = undefined;
    let resolveNextHistory!: (value: Array<Record<string, unknown>>) => void;
    mockListConversations
      .mockResolvedValueOnce([
        {
          id: 72,
          title: "Leg day plan",
          created_at: "2026-06-25T17:00:00Z",
          updated_at: "2026-06-25T17:05:00Z",
          last_message_at: "2026-06-25T17:05:00Z",
        },
      ])
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveNextHistory = resolve;
        }),
      );

    const view = render(<ChatRouteComponent userId="user-123" />);

    expect(await screen.findByText("Leg day plan")).toBeInTheDocument();
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/chat",
        search: { createChat: true },
        replace: true,
      });
    });

    mockNavigate.mockClear();
    view.rerender(<ChatRouteComponent userId="user-456" />);

    expect(screen.queryByText("Leg day plan")).not.toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/chat",
      search: { createChat: true },
      replace: true,
    });

    resolveNextHistory([
      {
        id: 88,
        title: "Back day plan",
        created_at: "2026-06-26T17:00:00Z",
        updated_at: "2026-06-26T17:05:00Z",
        last_message_at: "2026-06-26T17:05:00Z",
      },
    ]);

    expect(await screen.findByText("Back day plan")).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith(
      expect.objectContaining({ search: { conversationId: "88" } }),
    );
  });

  it("discards the previous account's draft when the signed-in user changes", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));

    const view = render(<ChatRouteComponent userId="user-123" />);
    const promptBox = await screen.findByPlaceholderText(
      "Ask about training, recovery, exercise choices, or FitTrack usage...",
    );
    await user.type(promptBox, "private draft");

    view.rerender(<ChatRouteComponent userId="user-456" />);

    expect(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toHaveValue("");
  });

  it("opens a blank draft from chat history without persisting it", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockListConversations.mockResolvedValue([
      {
        id: 41,
        title: "Leg day plan",
        created_at: "2026-06-25T17:00:00Z",
        updated_at: "2026-06-25T17:05:00Z",
        last_message_at: "2026-06-25T17:05:00Z",
      },
    ]);

    render(<ChatRouteComponent />);

    expect(await screen.findByText("Leg day plan")).toBeInTheDocument();
    const newChatButtons = screen.getAllByRole("button", { name: "New Chat" });
    await user.click(newChatButtons.at(-1)!);

    expect(mockCreateConversation).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/chat",
      search: { createChat: true },
    });
    expect(mockListConversations).toHaveBeenCalledTimes(1);
  });

  it("clears an unsent draft when starting another new chat", async () => {
    const user = userEvent.setup();
    mockSearch.conversationId = undefined;
    mockSearch.createChat = true;
    mockListConversations.mockResolvedValue([]);

    render(<ChatRouteComponent />);

    const composer = await screen.findByPlaceholderText(
      "Ask about training, recovery, exercise choices, or FitTrack usage...",
    );
    await user.type(composer, "Keep this draft");
    await user.click(screen.getAllByRole("button", { name: "New Chat" })[0]);

    expect(composer).toHaveValue("");
    expect(mockCreateConversation).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/chat",
      search: { createChat: true },
    });
  });

  it("clears the composer after the first prompt creates and routes to a conversation", async () => {
    const user = userEvent.setup();
    const navigation = deferredPromise<void>();
    mockSearch.conversationId = undefined;
    mockSearch.createChat = true;
    mockNavigate.mockReturnValue(navigation.promise);
    mockListConversations
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 73,
          created_at: "2026-06-26T17:00:00Z",
          updated_at: "2026-06-26T17:00:00Z",
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 73,
          title: "What should we train",
          created_at: "2026-06-26T17:00:00Z",
          updated_at: "2026-06-26T17:05:00Z",
          last_message_at: "2026-06-26T17:05:00Z",
        },
      ]);
    mockCreateConversation.mockResolvedValue({
      id: 73,
      created_at: "2026-06-26T17:00:00Z",
      updated_at: "2026-06-26T17:00:00Z",
    });
    mockGetConversation.mockResolvedValue({
      conversation: {
        id: 73,
        title: "What should we train",
        created_at: "2026-06-26T17:00:00Z",
        updated_at: "2026-06-26T17:05:00Z",
        last_message_at: "2026-06-26T17:05:00Z",
      },
      messages: [],
    });
    mockStreamMessage.mockImplementation(
      async (
        _conversationId: number,
        _prompt: string,
        options?: {
          onStart?: (event: Record<string, unknown>) => void;
          onDone?: (event: Record<string, unknown>) => void;
        },
      ) => {
        options?.onStart?.({
          type: "start",
          message_id: 72,
        });
        options?.onDone?.({
          type: "done",
          message_id: 72,
          text: "Start with squats.",
        });

        return {
          doneEvent: {
            type: "done",
            message_id: 72,
            text: "Start with squats.",
          },
          endedWithError: false,
        };
      },
    );

    const view = render(<ChatRouteComponent />);

    await user.type(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
      "What should we train?",
    );
    const submitClick = user.click(
      screen.getByRole("button", { name: "Send" }),
    );

    await waitFor(() => {
      expect(mockCreateConversation).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/chat",
        search: { conversationId: "73" },
        replace: true,
      });
    });
    mockSearch.conversationId = "73";
    mockSearch.createChat = undefined;
    view.rerender(<ChatRouteComponent />);
    navigation.resolve();
    await submitClick;

    await waitFor(() => {
      expect(mockStreamMessage).toHaveBeenCalledWith(
        73,
        "What should we train?",
        expect.any(Object),
      );
    });
    expect(
      getRenderedChatDraftStore().getDraft({
        type: "conversation",
        conversationId: 73,
      }),
    ).toBe("");
    expect(
      screen.getByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toHaveValue("");
    expect(await screen.findByText("What should we train")).toBeInTheDocument();
    await waitFor(() => {
      expect(mockListConversations).toHaveBeenCalledTimes(3);
    });
  });

  it.each(["new prompt", "earlier prompt"])(
    "keeps the draft when recovery returns only the earlier turn after sending %s",
    async (prompt) => {
      const user = userEvent.setup();
      const timestamp = "2026-03-26T17:00:01Z";
      const message = {
        conversation_id: 41,
        status: "completed",
        created_at: timestamp,
        updated_at: timestamp,
        completed_at: timestamp,
      } as const;
      const detail = conversationDetail([
        { ...message, id: 71, role: "user", content: "earlier prompt" },
        { ...message, id: 72, role: "assistant", content: "Earlier answer" },
      ]);
      const error = new TypeError("Failed to fetch");
      mockGetConversation.mockResolvedValue(detail);
      mockStreamMessage.mockRejectedValue(error);
      mockRequestRecovery.mockResolvedValue({ status: "not_needed" });
      mockPollConversation.mockResolvedValue(detail);

      render(<ChatRouteComponent />);

      expect(await screen.findByText("Earlier answer")).toBeVisible();
      const composer = screen.getByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      );
      await user.type(composer, prompt);
      await user.click(screen.getByRole("button", { name: "Send" }));

      await waitFor(() => {
        expect(mockShowErrorToast).toHaveBeenCalledWith(
          error,
          "Failed to stream AI chat response",
        );
      });
      expect(composer).toHaveValue(prompt);
      expect(
        getRenderedChatDraftStore().getDraft({
          type: "conversation",
          conversationId: 41,
        }),
      ).toBe(prompt);
    },
  );

  it("recovers a completed reply when the stream dies before the start event reaches the client", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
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
          content: "Recovered answer",
          status: "completed",
          created_at: "2026-03-26T17:00:01Z",
          updated_at: "2026-03-26T17:00:02Z",
          completed_at: "2026-03-26T17:00:02Z",
        },
      ]),
    );

    render(<ChatRouteComponent />);

    await user.type(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
      "hello",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Recovered answer")).toBeInTheDocument();
    expect(screen.getByText("hello")).toBeInTheDocument();
    expect(
      getRenderedChatDraftStore().getDraft({
        type: "conversation",
        conversationId: 41,
      }),
    ).toBe("");
    expect(mockPollConversation).toHaveBeenCalledWith(
      41,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
    expect(mockRequestRecovery).toHaveBeenCalledWith(
      41,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "stream",
      outcome: "transport_ended_pre_terminal",
      stage: "pre_start",
    });
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "recovery",
      outcome: "recovered_completed",
    });
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "ux",
      outcome: "failure_toast_suppressed_due_to_successful_recovery",
    });
    expect(mockShowErrorToast).not.toHaveBeenCalled();
  });

  it("restores the prompt and shows new-conversation guidance on budget rejection", async () => {
    const message =
      "This conversation is too long. Start a new conversation to send your message.";
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockStreamMessage.mockRejectedValue({
      message,
      request_id: "req-123",
    });

    render(<ChatRouteComponent />);

    const promptBox = await screen.findByPlaceholderText(
      "Ask about training, recovery, exercise choices, or FitTrack usage...",
    );
    await user.type(promptBox, "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(mockShowErrorToast).toHaveBeenCalledWith(
        expect.objectContaining({
          message,
        }),
        "Failed to stream AI chat response",
      );
    });
    expect(mockRequestRecovery).not.toHaveBeenCalled();
    expect(mockPollConversation).not.toHaveBeenCalled();
    expect(mockReportTelemetry).toHaveBeenCalledWith(
      { category: "stream", outcome: "server_error", stage: "pre_start" },
      { category: "ux", outcome: "failure_toast_shown" },
    );
    expect(screen.getByText("What should we train today?")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toHaveValue("hello");
    expect(
      getRenderedChatDraftStore().getDraft({
        type: "conversation",
        conversationId: 41,
      }),
    ).toBe("hello");
  });

  it("keeps the prompt visible and shows the recovery failure when submit recovery fails before stream start", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockStreamMessage.mockRejectedValue(
      new Error("AI chat stream ended before a terminal event"),
    );
    mockRequestRecovery.mockRejectedValue(
      new Error("ai chat recovery is not configured"),
    );

    render(<ChatRouteComponent />);

    await user.type(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
      "hello",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toHaveValue("hello");
    expect(
      await screen.findByText("ai chat recovery is not configured"),
    ).toBeInTheDocument();
    expect(mockShowErrorToast).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "ai chat recovery is not configured",
      }),
      "Failed to stream AI chat response",
    );
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "recovery",
      outcome: "recovered_failed",
    });
  });
});
