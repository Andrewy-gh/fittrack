import Markdown from "react-markdown";
import { cn } from "@/lib/utils";

/** Renders Luna's display text without executing HTML or loading remote images. */
export function ChatReplyMarkdown({ content }: { readonly content: string }) {
  return (
    <div
      className={cn(
        "space-y-2 [overflow-wrap:anywhere] [&_p]:whitespace-pre-line",
        "[&_ol]:list-decimal [&_ul]:list-disc [&_:is(ol,ul)]:ps-5",
        "[&_li+li]:mt-1 [&_a]:underline [&_a]:underline-offset-2",
        "[&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold",
        "[&_blockquote]:border-s-2 [&_blockquote]:ps-3",
        "[&_pre]:whitespace-pre-wrap [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2",
      )}
    >
      <Markdown
        skipHtml
        disallowedElements={["img"]}
      >
        {content}
      </Markdown>
    </div>
  );
}
