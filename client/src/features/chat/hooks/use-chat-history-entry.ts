import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { listAIChatConversations } from "@/features/chat/api/ai-chat";
import { getErrorMessage } from "@/lib/errors";

/** Load only the signed-in account's history. Navigation belongs to the draft store and route. */
export function useChatHistoryEntry(userId?: string) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const client = useQueryClient();
  const queryKey = ["chat-history", userId] as const;
  const history = useQuery({
    queryKey,
    queryFn: ({ signal }) => listAIChatConversations({ signal }),
    enabled: Boolean(userId),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  async function refreshConversations() {
    if (!userId) return;
    // A create/delete may finish before the first list response. Refetch alone
    // would join that pre-mutation request when there is no cached data yet.
    const filters = { queryKey, exact: true, type: "active" } as const;
    await client.cancelQueries(filters);
    await client.refetchQueries(filters);
  }

  return {
    conversations: history.data ?? [],
    error: history.isError
      ? getErrorMessage(history.error, "Could not load recent chats.")
      : null,
    isCollapsed,
    isLoading: history.isLoading,
    isMobileOpen,
    refreshConversations,
    setIsCollapsed,
    setIsMobileOpen,
  };
}
