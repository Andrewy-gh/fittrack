import { parseConversationId } from "@/features/chat/utils/parse-conversation-id";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { vi } from "vitest";
import type {
  AIChatStreamDoneEvent,
  streamAIChatMessage,
  AIWorkoutDraft,
  AIWorkoutDraftStatus,
} from "@/features/chat/api/ai-chat";
import {
  ChatDraftProvider,
  useChatDraftStore,
} from "@/features/chat/utils/chat-draft-context";
import type { ChatDraftStore } from "@/features/chat/utils/chat-draft-store";

const mocks = vi.hoisted(() => ({
  mockSearch: {
    conversationId: "41" as string | undefined,
    createChat: undefined as true | undefined,
    checkout: undefined as "success" | "cancelled" | undefined,
    billing: undefined as "cancelled" | "portal-return" | undefined,
  },
  mockNavigate: vi.fn(),
  mockCreateConversation: vi.fn(),
  mockDeleteConversation: vi.fn(),
  mockGetConversation: vi.fn(),
  mockListConversations: vi.fn(),
  mockPollConversation: vi.fn(),
  mockResumeStream: vi.fn(),
  mockReportTelemetry: vi.fn(),
  mockRequestRecovery: vi.fn(),
  mockSaveLatestWorkoutDraft: vi.fn(),
  mockStopRun: vi.fn(),
  mockStreamMessage: vi.fn(),
  mockShowErrorToast: vi.fn(),
  mockToastError: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockBillingStatusQueryOptions: vi.fn(),
  mockFeatureAccessQueryOptions: vi.fn(),
  mockCreateBillingCheckoutSession: vi.fn(),
  mockCreateBillingCustomerPortalSession: vi.fn(),
  mockGetBillingStatus: vi.fn(),
  mockRedirectToBillingCheckout: vi.fn(),
  mockRedirectToBillingPortal: vi.fn(),
  mockGetFeatureAccess: vi.fn(),
  mockUseMutation: vi.fn(),
  mockUseQuery: vi.fn(),
  mockRefetchBillingStatus: vi.fn(),
  mockRefetchFeatureAccess: vi.fn(),
  mockBillingQueryResult: { value: undefined as unknown },
  mockFeatureAccessQueryResult: { value: undefined as unknown },
  mockCheckoutAccessQueryResult: { value: undefined as unknown },
  mockBillingCancellationQueryResult: { value: undefined as unknown },
}));

export const {
  mockSearch,
  mockNavigate,
  mockCreateConversation,
  mockDeleteConversation,
  mockGetConversation,
  mockListConversations,
  mockPollConversation,
  mockResumeStream,
  mockReportTelemetry,
  mockRequestRecovery,
  mockSaveLatestWorkoutDraft,
  mockStopRun,
  mockStreamMessage,
  mockShowErrorToast,
  mockToastError,
  mockToastSuccess,
  mockBillingStatusQueryOptions,
  mockFeatureAccessQueryOptions,
  mockCreateBillingCheckoutSession,
  mockCreateBillingCustomerPortalSession,
  mockGetBillingStatus,
  mockRedirectToBillingCheckout,
  mockRedirectToBillingPortal,
  mockGetFeatureAccess,
  mockUseMutation,
  mockUseQuery,
  mockRefetchBillingStatus,
  mockRefetchFeatureAccess,
  mockBillingQueryResult,
  mockFeatureAccessQueryResult,
  mockCheckoutAccessQueryResult,
  mockBillingCancellationQueryResult,
} = mocks;

vi.mock(import("@tanstack/react-query"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    useMutation: mocks.mockUseMutation,
    useQuery: (options: Parameters<typeof original.useQuery>[0]) => {
      const [scope] = options.queryKey;
      return scope === "billing" || scope === "feature-access"
        ? mocks.mockUseQuery(options)
        : original.useQuery(options);
    },
  };
});

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock(import("@/features/chat/api/ai-chat"), async (importOriginal) => ({
  ...(await importOriginal()),
  createAIChatConversation: mockCreateConversation,
  deleteAIChatConversation: mockDeleteConversation,
  getAIChatConversation: mockGetConversation,
  listAIChatConversations: mockListConversations,
  pollAIChatConversationUntilSettled: mockPollConversation,
  resumeAIChatMessageStream: mockResumeStream,
  reportAIChatTelemetry: mockReportTelemetry,
  requestAIChatMessageRecovery: mockRequestRecovery,
  saveAIChatLatestWorkoutDraft: mockSaveLatestWorkoutDraft,
  stopAIChatRun: mockStopRun,
  streamAIChatMessage: mockStreamMessage,
}));

vi.mock("@/features/chat/api/billing", () => ({
  billingStatusQueryOptions: mockBillingStatusQueryOptions,
  createBillingCustomerPortalSession: mockCreateBillingCustomerPortalSession,
  createBillingCheckoutSession: mockCreateBillingCheckoutSession,
  getBillingStatus: mockGetBillingStatus,
  redirectToBillingCheckout: mockRedirectToBillingCheckout,
  redirectToBillingPortal: mockRedirectToBillingPortal,
}));

vi.mock("@/features/chat/api/feature-access", () => ({
  featureAccessQueryOptions: mockFeatureAccessQueryOptions,
  getFeatureAccess: mockGetFeatureAccess,
  hasAIChatFeatureAccess: (
    grants?: Array<{
      feature_key: string;
    }>,
  ) => grants?.some((grant) => grant.feature_key === "ai_chatbot") ?? false,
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
    error: mockToastError,
    success: mockToastSuccess,
  },
}));

const { ChatPage } = await import("@/features/chat/pages/chat-page");

let renderedChatDraftStore: ChatDraftStore | null = null;

function CaptureChatDraftStore() {
  const store = useChatDraftStore();
  useEffect(() => {
    renderedChatDraftStore = store;
    return () => {
      if (renderedChatDraftStore === store) renderedChatDraftStore = null;
    };
  }, [store]);
  return null;
}

export function getRenderedChatDraftStore() {
  if (!renderedChatDraftStore) {
    throw new Error("Chat draft store has not been rendered");
  }
  return renderedChatDraftStore;
}

export function ChatRouteComponent({
  userId = "user-123",
}: {
  userId?: string;
} = {}) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <ChatDraftProvider key={userId ?? "signed-out"}>
        <CaptureChatDraftStore />
        <ChatPage
          userId={userId}
          conversationId={parseConversationId(mockSearch.conversationId)}
          conversationIdSearch={mockSearch.conversationId}
          createChat={mockSearch.createChat}
          checkout={mockSearch.checkout}
          billing={mockSearch.billing}
        />
      </ChatDraftProvider>
    </QueryClientProvider>
  );
}

export function conversationDetail(
  messages: Array<Record<string, unknown>>,
  activeRun?: Record<string, unknown>,
  latestWorkoutDraft?: AIWorkoutDraft,
  latestWorkoutDraftStatus?: AIWorkoutDraftStatus,
) {
  return {
    conversation: {
      id: 41,
      created_at: "2026-03-26T17:00:00Z",
      updated_at: "2026-03-26T17:00:00Z",
      latest_workout_draft: latestWorkoutDraft,
      latest_workout_draft_status: latestWorkoutDraftStatus,
    },
    messages,
    active_run: activeRun,
  };
}

export function deferredPromise<T>() {
  return Promise.withResolvers<T>();
}

export function resetChatRouteMocks() {
  renderedChatDraftStore = null;
  window.sessionStorage.clear();
  window.localStorage.clear();
  mockSearch.conversationId = "41";
  mockSearch.createChat = undefined;
  mockSearch.checkout = undefined;
  mockSearch.billing = undefined;
  mockNavigate.mockReset();
  mockCreateConversation.mockReset();
  mockDeleteConversation.mockReset();
  mockGetConversation.mockReset();
  mockListConversations.mockReset();
  mockPollConversation.mockReset();
  mockResumeStream.mockReset();
  mockReportTelemetry.mockReset();
  mockRequestRecovery.mockReset();
  mockSaveLatestWorkoutDraft.mockReset();
  mockStopRun.mockReset();
  mockStreamMessage.mockReset();
  mockShowErrorToast.mockReset();
  mockToastError.mockReset();
  mockToastSuccess.mockReset();
  mockBillingStatusQueryOptions.mockReset();
  mockFeatureAccessQueryOptions.mockReset();
  mockCreateBillingCheckoutSession.mockReset();
  mockCreateBillingCustomerPortalSession.mockReset();
  mockGetBillingStatus.mockReset();
  mockRedirectToBillingCheckout.mockReset();
  mockRedirectToBillingPortal.mockReset();
  mockGetFeatureAccess.mockReset();
  mockUseMutation.mockReset();
  mockUseQuery.mockReset();
  mockRefetchBillingStatus.mockReset();
  mockRefetchFeatureAccess.mockReset();
  mockBillingStatusQueryOptions.mockReturnValue({
    queryKey: ["billing", "ai-chatbot", "status", "user-123"],
    queryFn: vi.fn(),
  });
  mockFeatureAccessQueryOptions.mockReturnValue({
    queryKey: ["feature-access", "user-123"],
    queryFn: vi.fn(),
  });
  mockBillingQueryResult.value = {
    data: {
      feature_key: "ai_chatbot",
      has_access: true,
      subscription: {
        stripe_subscription_id: "sub_123",
        status: "active",
        cancellation_scheduled: false,
      },
    },
    isLoading: false,
    isPending: false,
    refetch: mockRefetchBillingStatus,
  };
  mockFeatureAccessQueryResult.value = {
    data: [
      {
        feature_key: "ai_chatbot",
      },
    ],
    isLoading: false,
    isPending: false,
    refetch: mockRefetchFeatureAccess,
  };
  mockCheckoutAccessQueryResult.value = {
    data: undefined,
    error: null,
    isFetching: false,
    isError: false,
    isSuccess: false,
  };
  mockBillingCancellationQueryResult.value = {
    data: undefined,
    error: null,
    isFetching: false,
    isError: false,
    isSuccess: false,
  };
  mockUseQuery.mockImplementation((options: { queryKey?: unknown[] }) => {
    if (options.queryKey?.[0] === "feature-access") {
      return mockFeatureAccessQueryResult.value;
    }
    if (options.queryKey?.[2] === "checkout-access") {
      return mockCheckoutAccessQueryResult.value;
    }
    if (options.queryKey?.[2] === "billing-cancellation") {
      return mockBillingCancellationQueryResult.value;
    }
    return mockBillingQueryResult.value;
  });
  mockCreateBillingCheckoutSession.mockResolvedValue({
    url: "https://checkout.stripe.test/session",
  });
  mockCreateBillingCustomerPortalSession.mockResolvedValue({
    url: "https://billing.stripe.test/session",
  });
  mockRefetchBillingStatus.mockResolvedValue(mockBillingQueryResult.value);
  mockRefetchFeatureAccess.mockResolvedValue(
    mockFeatureAccessQueryResult.value,
  );
  mockGetBillingStatus.mockResolvedValue(
    (
      mockBillingQueryResult.value as {
        data: unknown;
      }
    ).data,
  );
  mockGetFeatureAccess.mockResolvedValue(
    (
      mockFeatureAccessQueryResult.value as {
        data: unknown;
      }
    ).data,
  );
  mockUseMutation.mockImplementation(
    (options: {
      mutationFn: () => Promise<{ url: string }>;
      onSuccess: (session: { url: string }) => void;
      onError: (error: unknown) => void;
    }) => ({
      isPending: false,
      mutate: () => {
        void options
          .mutationFn()
          .then(options.onSuccess)
          .catch(options.onError);
      },
    }),
  );
  mockReportTelemetry.mockResolvedValue(undefined);
  mockDeleteConversation.mockResolvedValue(undefined);
  mockListConversations.mockResolvedValue([]);
  mockResumeStream.mockResolvedValue({
    doneEvent: {
      type: "done",
      message_id: 61,
      text: "resumed",
    },
    endedWithError: false,
  });
  mockRequestRecovery.mockResolvedValue({
    conversation_id: 41,
    run_id: 61,
    status: "queued",
  });
}

export function mockCompletedStream(text: string, draft?: AIWorkoutDraft) {
  const complete: typeof streamAIChatMessage = async (
    _conversationId,
    _prompt,
    handlers,
  ) => {
    handlers?.onStart?.({ type: "start", message_id: 72 });
    const doneEvent: AIChatStreamDoneEvent = {
      type: "done",
      message_id: 72,
      text,
      ...(draft && { workout_draft: draft }),
    };
    handlers?.onDone?.(doneEvent);
    return { doneEvent, endedWithError: false };
  };
  mockStreamMessage.mockImplementation(complete);
}
