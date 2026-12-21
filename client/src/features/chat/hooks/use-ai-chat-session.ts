import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ChatOperationController } from "../utils/chat-operation-controller";
type UseAIChatSessionOptions = {
  userId?: string;
  conversationId: number | null;
  initialPrompt: string;
  onPromptChange: (prompt: string) => void;
  onPromptStarted: (conversationId: number) => void;
  onNewConversationCreated: (conversationId: number) => void;
  onConversationCreated: (conversationId: number) => Promise<void>;
};

/** Project one controller snapshot to the composer, conversation and workout controls. */
export function useAIChatSession({
  userId = "",
  conversationId,
  initialPrompt,
  onPromptChange,
  onPromptStarted,
  onNewConversationCreated,
  onConversationCreated,
}: UseAIChatSessionOptions) {
  const callbacksRef = useRef({
    onPromptChange,
    onPromptStarted,
    onNewConversationCreated,
    onConversationCreated,
  });

  useLayoutEffect(() => {
    callbacksRef.current = {
      onPromptChange,
      onPromptStarted,
      onNewConversationCreated,
      onConversationCreated,
    };
  }, [
    onConversationCreated,
    onNewConversationCreated,
    onPromptChange,
    onPromptStarted,
  ]);

  const [controller] = useState(
    () =>
      new ChatOperationController({
        initialPrompt,
        onConversationCreated: (createdConversationId) =>
          callbacksRef.current.onConversationCreated(createdConversationId),
        onPromptStarted: (startedConversationId) =>
          callbacksRef.current.onPromptStarted(startedConversationId),
        onNewConversationCreated: (createdConversationId) =>
          callbacksRef.current.onNewConversationCreated(createdConversationId),
      }),
  );

  const operationSnapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useLayoutEffect(() => {
    const attachment = controller.attach();
    return () => controller.detach(attachment);
  }, [controller]);

  const {
    conversation,
    messages,
    prompt,
    latestWorkoutDraftMessageId,
    status,
  } = operationSnapshot.session;
  const setPrompt = useCallback(
    (value: string) => {
      controller.setPrompt(value);
      callbacksRef.current.onPromptChange(value);
    },
    [controller],
  );

  useLayoutEffect(() => {
    controller.handleRoute(conversationId, initialPrompt);
  }, [conversationId, controller, initialPrompt]);

  const submitPrompt = useCallback(
    () => controller.submitPrompt({ conversationId, prompt }),
    [conversationId, controller, prompt],
  );

  const submitPromptValue = useCallback(
    (value: string) =>
      controller.submitPrompt({ conversationId, prompt: value }),
    [conversationId, controller],
  );

  const saveLatestWorkoutDraft = useCallback(
    () => controller.saveLatestWorkoutDraft(userId),
    [controller, userId],
  );

  const isSubmitting = operationSnapshot.phase !== "idle";
  const canStop =
    operationSnapshot.runId !== null &&
    (operationSnapshot.phase === "streaming" ||
      operationSnapshot.phase === "recovering");

  return {
    conversation,
    messages,
    prompt,
    setPrompt,
    isLoadingConversation: status.kind === "loading",
    isSubmitting,
    loadError:
      status.kind === "error"
        ? status.message
        : status.kind === "saving"
          ? status.loadError
          : null,
    isSavingWorkoutDraft: status.kind === "saving",
    latestWorkoutDraftMessageId,
    resetConversation: controller.resetConversation,
    submitPrompt,
    submitPromptValue,
    saveLatestWorkoutDraft,
    stopRun: controller.stopRun,
    canStop,
  };
}
