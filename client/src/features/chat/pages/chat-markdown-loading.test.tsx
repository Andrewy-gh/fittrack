import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { streamAIChatMessage } from "../api/ai-chat";
import {
  ChatRouteComponent,
  conversationDetail,
  deferredPromise,
  mockGetConversation,
  mockStreamMessage,
  resetChatRouteMocks,
} from "../test/chat-page-test-utils";

// One cold import spans history, a streaming answer and a batched answer.
const formatter = vi.hoisted(() => Promise.withResolvers<void>());
vi.mock(import("../components/chat-reply-markdown"), async (importOriginal) => {
  await formatter.promise;
  return importOriginal();
});

it("keeps replies and the focused composer usable until Markdown is ready", async () => {
  resetChatRouteMocks();
  const user = userEvent.setup();
  const finish = deferredPromise<void>();
  const saved = {
    id: 71,
    conversation_id: 41,
    role: "assistant",
    status: "completed",
    content: "**Saved**",
  };
  const history = [saved];
  mockGetConversation.mockImplementation(async () =>
    conversationDetail([...history]),
  );
  mockStreamMessage.mockImplementation(
    async (
      _id: number,
      prompt: string,
      handlers: Parameters<typeof streamAIChatMessage>[2],
    ) => {
      const id = prompt === "slow" ? 72 : 73;
      handlers?.onStart?.({ type: "start", message_id: id });
      if (prompt === "slow") {
        handlers?.onDelta?.({ type: "delta", delta: "Partial" });
        await finish.promise;
      }
      const text = `**${prompt} answer**`;
      history.push({ ...saved, id, content: text });
      const doneEvent = { type: "done", message_id: id, text } as const;
      handlers?.onDone?.(doneEvent);
      return { doneEvent, endedWithError: false };
    },
  );

  render(<ChatRouteComponent />);
  expect(await screen.findByText("**Saved**")).toBeVisible();
  expect(screen.getByRole("button", { name: /copy/i })).toBeEnabled();
  const composer = screen.getByRole("textbox", { name: "Message" });
  await user.type(composer, "slow{Enter}");
  expect(await screen.findByText("Partial")).toBeVisible();
  expect(
    screen.getByRole("status", { name: "Assistant is typing" }),
  ).toBeVisible();
  await act(async () => finish.resolve());
  expect(await screen.findByText("**slow answer**")).toBeVisible();

  await user.type(composer, "fast{Enter}");
  expect(await screen.findByText("**fast answer**")).toBeVisible();
  expect(
    screen.queryByRole("status", { name: "Assistant is typing" }),
  ).toBeNull();
  await user.type(composer, "follow up");
  expect(composer).toHaveFocus();
  await act(async () => {
    formatter.resolve();
    await vi.dynamicImportSettled();
  });
  expect(
    await screen.findByText("fast answer", { selector: "strong" }),
  ).toBeVisible();
  expect(composer).toHaveFocus();
  expect(composer).toHaveValue("follow up");
});
