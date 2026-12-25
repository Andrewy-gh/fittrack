import { fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { ChatMessageActions } from "./chat-message-actions";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubClipboard(clipboard: Pick<Clipboard, "writeText"> | undefined) {
  vi.stubGlobal("navigator", { clipboard });
}

it("reports an error when the browser has no clipboard", async () => {
  stubClipboard(undefined);
  const error = vi.spyOn(toast, "error").mockReturnValue("toast");
  render(<ChatMessageActions content="Bench plan" />);

  fireEvent.click(screen.getByRole("button", { name: "Copy" }));

  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith("Could not copy message"),
  );
  expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
});

it("confirms a successful copy", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  stubClipboard({ writeText });
  render(<ChatMessageActions content="Bench plan" />);

  fireEvent.click(screen.getByRole("button", { name: "Copy" }));

  expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
  expect(writeText).toHaveBeenCalledWith("Bench plan");
});
