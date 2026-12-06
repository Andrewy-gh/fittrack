import {
  getAIChatConversation,
  pollAIChatConversationUntilSettled,
  requestAIChatMessageRecovery,
  resumeAIChatMessageStream,
  type AIChatConversationDetail,
} from "@/features/chat/api/ai-chat";
import { isAbortError } from "@/features/chat/utils/ai-chat-observability";
import { getErrorMessage } from "@/lib/errors";
import { clearResumeCursor, getResumeAfterSequence } from "./chat-resume";
import type {
  ChatSessionState,
  ConversationRequestOptions,
  ConversationRequestResult,
  ConversationResumeResult,
} from "./chat-session-types";
import { ChatRequestFailure } from "./chat-session-types";

type RequestContext = {
  state: ChatSessionState;
  signal: AbortSignal;
  isCurrent: () => boolean;
};

type RecoveryRequestFailure = {
  readonly cause: unknown;
};

/** Load detail only while this route/request still owns its callbacks. */
export async function loadConversation(
  id: number,
  opts: ConversationRequestOptions | undefined,
  { state, signal, isCurrent }: RequestContext,
): Promise<ConversationRequestResult> {
  try {
    const detail = await getAIChatConversation(id, { signal });
    if (signal.aborted || !isCurrent()) {
      return { kind: "cancelled" };
    }
    state.setConversation(detail.conversation);
    state.setMessages(detail.messages);
    if (!opts?.silent) {
      state.setLatestWorkoutDraftMessageId(null);
    }
    if (!detail.active_run) {
      clearResumeCursor(id);
    }
    state.setLoadError(null);
    return { kind: "loaded", detail };
  } catch (error) {
    if (signal.aborted || !isCurrent() || isAbortError(error)) {
      return { kind: "cancelled" };
    }
    state.setLoadError(getErrorMessage(error));
    return { kind: "failed", error: new ChatRequestFailure("load", error) };
  }
}

/** Request server recovery, then observe persisted state until settled or cancelled. */
export async function recoverConversation(
  id: number,
  opts: ConversationRequestOptions | undefined,
  { state, signal, isCurrent }: RequestContext,
): Promise<ConversationRequestResult> {
  let recoveryRequestError: RecoveryRequestFailure | null = null;
  let shouldRetryRecovery = false;

  const requestRecovery = async () => {
    try {
      const response = await requestAIChatMessageRecovery(id, { signal });
      shouldRetryRecovery = response.status === "not_needed";
    } catch (error) {
      if (signal.aborted || isAbortError(error)) throw error;
      recoveryRequestError = recoveryRequestError ?? { cause: error };
      shouldRetryRecovery = false;
    }
  };

  try {
    await requestRecovery();
    const detail = await pollAIChatConversationUntilSettled(id, {
      signal,
      onStreaming: async () => {
        if (shouldRetryRecovery) await requestRecovery();
      },
    });
    if (signal.aborted || !isCurrent()) {
      return { kind: "cancelled" };
    }
    state.setConversation(detail.conversation);
    state.setMessages(detail.messages);
    state.setLatestWorkoutDraftMessageId(null);
    state.setLoadError(null);
    return { kind: "loaded", detail };
  } catch (error) {
    if (signal.aborted || !isCurrent() || isAbortError(error)) {
      return { kind: "cancelled" };
    }
    const recoveryFailure: RecoveryRequestFailure = recoveryRequestError ?? {
      cause: undefined,
    };
    if (!opts?.silent) {
      state.setLoadError(getErrorMessage(recoveryFailure.cause ?? error));
    }
    return {
      kind: "failed",
      error: new ChatRequestFailure("recover", recoveryFailure.cause ?? error),
    };
  }
}

/** Resume the loaded active run without taking ownership of its lifecycle. */
export async function resumeConversation(
  detail: AIChatConversationDetail,
  runId: number,
  signal: AbortSignal,
  ownsAttempt: () => boolean,
  callbacks: Omit<
    NonNullable<Parameters<typeof resumeAIChatMessageStream>[3]>,
    "signal"
  >,
  reload: () => Promise<ConversationRequestResult>,
): Promise<ConversationResumeResult> {
  try {
    const streamResult = await resumeAIChatMessageStream(
      detail.conversation.id,
      runId,
      getResumeAfterSequence(detail),
      {
        ...callbacks,
        signal,
      },
    );
    if (signal.aborted || !ownsAttempt()) {
      return { kind: "cancelled" };
    }

    const refreshed = await reload();
    if (refreshed.kind === "cancelled" || !ownsAttempt())
      return { kind: "cancelled" };
    // An SSE error can mean a replay/read failure. Only a done event carries
    // terminal evidence; a failed reload cannot turn transport failure into it.
    const event = streamResult.doneEvent;
    return {
      kind: "finished",
      reload: refreshed,
      stream:
        event?.type === "done"
          ? { kind: "terminal", status: event.status ?? "completed" }
          : {
              kind: "unconfirmed",
              error: new ChatRequestFailure(
                "resume",
                new Error(
                  event?.type === "error"
                    ? event.message
                    : "AI chat resume failed",
                ),
              ),
            },
    };
  } catch (error) {
    if (signal.aborted || !ownsAttempt() || isAbortError(error)) {
      return { kind: "cancelled" };
    }
    return { kind: "failed", error: new ChatRequestFailure("resume", error) };
  }
}
