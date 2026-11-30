import Markdown from "react-markdown";
import { cn } from "@/lib/utils";
import { ChatTypingIndicator } from "./chat-typing-indicator";

/** Renders Luna's display text without executing HTML or loading remote images. */
export function ChatReplyMarkdown({
  content,
  isStreaming,
}: {
  readonly content: string;
  readonly isStreaming: boolean;
}) {
  return (
    <div
      className={cn(
        "space-y-2 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line",
        "[&_ol]:list-decimal [&_ul]:list-disc [&_:is(ol,ul)]:ps-5",
        "[&_li+li]:mt-1 [&_a]:underline [&_a]:underline-offset-2",
        "[&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold",
        "[&_blockquote]:border-s-2 [&_blockquote]:ps-3",
        "[&_pre]:whitespace-pre-wrap [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2",
        // A final paragraph shares its last line with the dots; lists and code stay blocks.
        isStreaming && "[&>p:nth-last-child(2)]:inline",
      )}
    >
      <Markdown
        skipHtml
        disallowedElements={["img"]}
      >
        {content}
      </Markdown>
      {isStreaming ? <ChatTypingIndicator className="[p+&]:ml-1" /> : null}
    </div>
  );
}
