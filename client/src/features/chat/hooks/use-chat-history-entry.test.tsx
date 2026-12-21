import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { client as apiClient } from "@/client/client.gen";
import { useChatHistoryEntry } from "./use-chat-history-entry";

function history(id: number, title: string) {
  return Response.json([
    {
      id,
      title,
      created_at: "2026-06-25T17:00:00Z",
      updated_at: "2026-06-25T17:05:00Z",
    },
  ]);
}

function renderHistory(userId?: string) {
  apiClient.setConfig({ baseUrl: "http://localhost/api" });
  const client = new QueryClient();
  return renderHook((id: string | undefined) => useChatHistoryEntry(id), {
    initialProps: userId,
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe("useChatHistoryEntry", () => {
  afterEach(() => {
    apiClient.setConfig({ baseUrl: "/api" });
    vi.unstubAllGlobals();
  });

  it("isolates a pending refresh across account changes and clears history on sign-out", async () => {
    const stale = Promise.withResolvers<Response>();
    const fetchHistory = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(history(72, "First account"))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(history(88, "Second account"));
    vi.stubGlobal("fetch", fetchHistory);

    const { result, rerender } = renderHistory("user-1");
    await waitFor(() =>
      expect(result.current.conversations[0]?.title).toBe("First account"),
    );
    let refreshing: Promise<void> | undefined;
    act(() => {
      refreshing = result.current.refreshConversations();
    });
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2));

    rerender("user-2");
    expect(result.current.conversations).toEqual([]);
    await waitFor(() =>
      expect(result.current.conversations[0]?.title).toBe("Second account"),
    );
    await act(async () => {
      stale.resolve(history(73, "Stale refresh"));
      await refreshing;
    });
    expect(result.current.conversations[0]?.title).toBe("Second account");

    rerender(undefined);
    await act(async () => result.current.refreshConversations());
    expect(result.current.conversations).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(fetchHistory).toHaveBeenCalledTimes(3);
  });

  it("retries failed history on explicit refresh without keeping the error", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new Error("Recent chats failed"))
        .mockResolvedValueOnce(history(42, "Recovered")),
    );
    const { result } = renderHistory("user-1");

    await waitFor(() =>
      expect(result.current.error).toBe("Recent chats failed"),
    );
    expect(result.current.isLoading).toBe(false);
    await act(async () => result.current.refreshConversations());
    await waitFor(() =>
      expect(result.current.conversations[0]?.title).toBe("Recovered"),
    );
    expect(result.current.error).toBeNull();
  });
});
