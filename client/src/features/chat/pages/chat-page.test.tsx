import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it } from "vitest";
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
  mockResumeStream,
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

    render(<ChatRouteComponent />);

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

  it("dismisses only the confirmation on Escape and keeps history interactive", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockListConversations.mockResolvedValue([
      {
        id: 72,
        title: "Leg day plan",
        created_at: "2026-06-24T17:00:00Z",
        updated_at: "2026-06-24T17:05:00Z",
      },
    ]);

    render(<ChatRouteComponent />);
    await user.click(screen.getByRole("button", { name: "Open chat history" }));
    const drawer = await screen.findByRole("dialog", { name: "Chat history" });
    await user.click(
      await within(drawer).findByRole("button", {
        name: "More options for Leg day plan",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await screen.findByRole("alertdialog");

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("dialog", { name: "Chat history" }),
    ).toBeInTheDocument();
    expect(mockDeleteConversation).not.toHaveBeenCalled();

    await user.click(
      within(drawer).getByRole("button", {
        name: "More options for Leg day plan",
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(drawer).toBeInTheDocument();
    expect(mockDeleteConversation).not.toHaveBeenCalled();
    expect(mockListConversations).toHaveBeenCalledTimes(1);
    expect(within(drawer).getByText("Leg day plan")).toBeInTheDocument();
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

  it("drafts an example prompt without submitting it", async () => {
    const user = userEvent.setup();
    mockSearch.conversationId = undefined;
    mockListConversations.mockResolvedValue([]);

    render(<ChatRouteComponent />);

    await user.click(
      await screen.findByRole("button", {
        name: "Build me a 45-min push day",
      }),
    );

    expect(
      screen.getByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toHaveValue("Build me a 45-min push day");
    expect(mockCreateConversation).not.toHaveBeenCalled();
    expect(mockStreamMessage).not.toHaveBeenCalled();
    expect(mockListConversations).toHaveBeenCalledTimes(1);
  });

  it("lets desktop users collapse and expand chat history", async () => {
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

    const expandedHistory = await screen.findByLabelText("Chat history");
    expect(
      await within(expandedHistory).findByRole("button", {
        name: /^Leg day plan/,
      }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(expandedHistory).getByText("Current conversation"),
    ).toBeInTheDocument();
    expect(expandedHistory).toHaveClass("lg:fixed", "lg:left-0");
    expect(screen.getByTestId("chat-page-layout")).toHaveClass(
      "lg:px-chat-gutter",
    );
    expect(screen.getByTestId("chat-main-pane")).toHaveClass(
      "mx-auto",
      "max-w-3xl",
    );

    await user.click(
      screen.getByRole("button", { name: "Collapse chat history" }),
    );

    expect(
      screen.getByRole("button", { name: "Expand chat history" }),
    ).toBeInTheDocument();
    const collapsedHistory = screen.getByLabelText("Collapsed chat history");
    expect(collapsedHistory).toHaveClass("lg:fixed", "lg:left-0");
    expect(screen.getByTestId("chat-page-layout")).toHaveClass(
      "lg:px-chat-gutter",
    );
    expect(screen.getByTestId("chat-main-pane")).toHaveClass(
      "mx-auto",
      "max-w-3xl",
    );
    expect(
      within(collapsedHistory)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Expand chat history", "New Chat"]);
    expect(
      screen.queryByLabelText("Collapse chat history"),
    ).not.toBeInTheDocument();
  });

  it("keeps partial output visible with a retryable Stop after reconciliation fails", async () => {
    const user = userEvent.setup();
    mockGetConversation
      .mockResolvedValueOnce(
        conversationDetail(
          [
            {
              id: 61,
              conversation_id: 41,
              role: "assistant",
              content: "partial response to preserve",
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
      .mockRejectedValue(new Error("Reconciliation unavailable"));
    mockResumeStream.mockReturnValue(new Promise(() => undefined));
    mockStopRun.mockRejectedValue(new Error("Stop unavailable"));

    const { rerender } = render(<ChatRouteComponent />);
    await screen.findByText("partial response to preserve");
    const stop = screen.getByRole("button", { name: "Stop response" });
    await user.click(stop);

    await screen.findByText("Reconciliation unavailable");
    await waitFor(() => expect(stop).toBeEnabled());
    expect(screen.getByText("partial response to preserve")).toBeVisible();
    expect(screen.getByRole("textbox")).toBeDisabled();

    mockGetConversation.mockRejectedValue(
      new Error("Different chat unavailable"),
    );
    mockSearch.conversationId = "42";
    rerender(<ChatRouteComponent />);
    await screen.findByText("Different chat unavailable");
    expect(
      screen.queryByText("partial response to preserve"),
    ).not.toBeInTheDocument();
  });

  it("removes typing immediately while durable Stop is pending", async () => {
    const user = userEvent.setup();
    const stopRequest = deferredPromise<Record<string, unknown>>();
    mockGetConversation.mockResolvedValue(
      conversationDetail(
        [
          {
            id: 61,
            conversation_id: 41,
            role: "assistant",
            content: "partial response",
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
    mockResumeStream.mockImplementation(() => new Promise(() => undefined));
    mockStopRun.mockReturnValue(stopRequest.promise);

    render(<ChatRouteComponent />);

    expect(
      await screen.findByRole("status", { name: "Assistant is typing" }),
    ).toBeInTheDocument();
    const stopButton = screen.getByRole("button", { name: "Stop response" });
    expect(stopButton).toBeEnabled();

    await user.click(stopButton);

    expect(mockStopRun).toHaveBeenCalledWith(41, 91);
    expect(
      screen.queryByRole("status", { name: "Assistant is typing" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop response" }),
    ).toBeDisabled();
    expect(
      screen.getByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
    ).toBeDisabled();

    stopRequest.resolve({
      conversation_id: 41,
      run_id: 91,
      message_id: 61,
      status: "stopped",
      text: "authoritative partial response",
      sequence: 2,
    });

    expect(
      await screen.findByText("authoritative partial response"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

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
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "stream",
      outcome: "server_error",
      stage: "pre_start",
    });
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "ux",
      outcome: "failure_toast_shown",
    });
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

  it("ignores late initial load results after the conversation is cleared", async () => {
    const initialLoad =
      deferredPromise<ReturnType<typeof conversationDetail>>();
    mockGetConversation.mockReturnValue(initialLoad.promise);

    const view = render(<ChatRouteComponent />);

    await waitFor(() => {
      expect(mockGetConversation).toHaveBeenCalledTimes(1);
    });

    mockSearch.conversationId = undefined;
    view.rerender(<ChatRouteComponent />);

    await waitFor(() => {
      expect(
        screen.getByText("What should we train today?"),
      ).toBeInTheDocument();
    });

    initialLoad.resolve(
      conversationDetail([
        {
          id: 61,
          conversation_id: 41,
          role: "assistant",
          content: "stale reply",
          status: "streaming",
          created_at: "2026-03-26T17:00:00Z",
          updated_at: "2026-03-26T17:00:01Z",
        },
      ]),
    );

    await waitFor(() => {
      expect(screen.queryByText("stale reply")).not.toBeInTheDocument();
    });
    expect(mockPollConversation).not.toHaveBeenCalled();
  });

  it("ignores late recovery results after the conversation is cleared", async () => {
    const recovery = deferredPromise<ReturnType<typeof conversationDetail>>();
    mockGetConversation.mockResolvedValue(
      conversationDetail([
        {
          id: 61,
          conversation_id: 41,
          role: "assistant",
          content: "partial",
          status: "streaming",
          created_at: "2026-03-26T17:00:00Z",
          updated_at: "2026-03-26T17:00:01Z",
        },
      ]),
    );
    mockPollConversation.mockReturnValue(recovery.promise);

    const view = render(<ChatRouteComponent />);

    await waitFor(() => {
      expect(mockPollConversation).toHaveBeenCalledTimes(1);
    });

    mockSearch.conversationId = undefined;
    view.rerender(<ChatRouteComponent />);

    await waitFor(() => {
      expect(
        screen.getByText("What should we train today?"),
      ).toBeInTheDocument();
    });

    recovery.resolve(
      conversationDetail([
        {
          id: 71,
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

    await waitFor(() => {
      expect(screen.queryByText("Recovered answer")).not.toBeInTheDocument();
    });
  });

  it("does not toast when submit recovery is aborted by clearing the conversation", async () => {
    const user = userEvent.setup();
    mockGetConversation.mockResolvedValue(conversationDetail([]));
    mockStreamMessage.mockRejectedValue(
      new Error("AI chat stream ended before a terminal event"),
    );
    mockPollConversation.mockImplementation(
      (_conversationId: number, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );

    const view = render(<ChatRouteComponent />);

    await user.type(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
      "hello",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(mockPollConversation).toHaveBeenCalledTimes(1);
    });

    mockSearch.conversationId = undefined;
    view.rerender(<ChatRouteComponent />);

    await waitFor(() => {
      expect(
        screen.getByPlaceholderText(
          "Ask about training, recovery, exercise choices, or FitTrack usage...",
        ),
      ).toBeEnabled();
    });
    expect(screen.getByText("What should we train today?")).toBeInTheDocument();
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "recovery",
      outcome: "recovery_aborted",
    });
  });

  it("stops retrying load-triggered recovery after the handoff is queued", async () => {
    mockGetConversation.mockResolvedValue(
      conversationDetail([
        {
          id: 61,
          conversation_id: 41,
          role: "assistant",
          content: "partial",
          status: "streaming",
          created_at: "2026-03-26T17:00:00Z",
          updated_at: "2026-03-26T17:00:01Z",
        },
      ]),
    );
    mockRequestRecovery
      .mockResolvedValueOnce({
        conversation_id: 41,
        status: "not_needed",
      })
      .mockResolvedValueOnce({
        conversation_id: 41,
        run_id: 61,
        status: "queued",
      });
    mockPollConversation.mockImplementation(
      async (
        _conversationId: number,
        options?: {
          onStreaming?: (
            detail: ReturnType<typeof conversationDetail>,
          ) => Promise<void> | void;
        },
      ) => {
        await options?.onStreaming?.(
          conversationDetail([
            {
              id: 61,
              conversation_id: 41,
              role: "assistant",
              content: "partial",
              status: "streaming",
              created_at: "2026-03-26T17:00:00Z",
              updated_at: "2026-03-26T17:00:01Z",
            },
          ]),
        );
        await options?.onStreaming?.(
          conversationDetail([
            {
              id: 61,
              conversation_id: 41,
              role: "assistant",
              content: "partial",
              status: "streaming",
              created_at: "2026-03-26T17:00:00Z",
              updated_at: "2026-03-26T17:00:01Z",
            },
          ]),
        );

        return conversationDetail([
          {
            id: 61,
            conversation_id: 41,
            role: "assistant",
            content: "Recovered answer",
            status: "completed",
            created_at: "2026-03-26T17:00:00Z",
            updated_at: "2026-03-26T17:00:02Z",
            completed_at: "2026-03-26T17:00:02Z",
          },
        ]);
      },
    );

    render(<ChatRouteComponent />);

    expect(await screen.findByText("Recovered answer")).toBeInTheDocument();
    expect(mockRequestRecovery).toHaveBeenCalledTimes(2);
    expect(mockRequestRecovery).toHaveBeenNthCalledWith(
      1,
      41,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
    expect(mockRequestRecovery).toHaveBeenNthCalledWith(
      2,
      41,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "recovery",
      outcome: "recovered_completed",
    });
  });

  it("does not reclassify a completed stream when the follow-up refresh fails", async () => {
    const user = userEvent.setup();
    mockGetConversation
      .mockResolvedValueOnce(conversationDetail([]))
      .mockRejectedValueOnce(new Error("refresh failed"));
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
          text: "Completed answer",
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

    render(<ChatRouteComponent />);

    await user.type(
      await screen.findByPlaceholderText(
        "Ask about training, recovery, exercise choices, or FitTrack usage...",
      ),
      "hello",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("refresh failed")).toBeInTheDocument();
    expect(mockReportTelemetry).toHaveBeenCalledWith({
      category: "stream",
      outcome: "completed",
      stage: "terminal",
    });
    expect(mockReportTelemetry).not.toHaveBeenCalledWith(
      expect.objectContaining({
        category: "stream",
        outcome: "transport_ended_pre_terminal",
      }),
    );
    expect(mockPollConversation).not.toHaveBeenCalled();
    expect(mockShowErrorToast).not.toHaveBeenCalled();
  });
});
