import { useLayoutEffect, useRef } from "react";
import type { ExercisecatalogEntry } from "@/client";
import { Button } from "@/components/ui/button";
import { useCatalogLinkMutation } from "@/features/exercises/api/exercise-catalog";
import type { OwnExercise } from "@/features/exercises/utils/exercise-search";

/**
 * Offers to link the user's exercise to the catalog entry they picked by the
 * same name. Only the Link button saves anything, and nothing waits for an answer.
 */
export function CatalogLinkOffer({
  exercise,
  entry,
  isLinked,
  onDismiss,
}: {
  exercise: OwnExercise;
  entry: ExercisecatalogEntry;
  isLinked: boolean;
  onDismiss: () => void;
}) {
  const message = useRef<HTMLParagraphElement>(null);
  const wasLinked = useRef(isLinked);
  const link = useCatalogLinkMutation();

  useLayoutEffect(() => {
    // The Link button is gone, so keep focus on the result.
    if (isLinked && !wasLinked.current)
      message.current?.focus({ preventScroll: true });
    wasLinked.current = isLinked;
  }, [isLinked]);

  return (
    <section
      aria-label="Link to the catalog"
      className="space-y-3 rounded-lg border border-l-4 border-l-primary bg-card p-4 text-sm [overflow-wrap:anywhere] dark:border-l-brand-accent"
    >
      <p
        ref={message}
        role="status"
        tabIndex={-1}
        className="outline-none"
      >
        {isLinked ? (
          <>
            <b>Linked to {entry.name}.</b> Your name and history are unchanged.
          </>
        ) : (
          <>
            Using your <b>{exercise.name}</b>. Link it to <b>{entry.name}</b> in
            the catalog? Your name and history stay the same.
          </>
        )}
      </p>
      {link.isError && (
        <p
          role="alert"
          className="text-destructive"
        >
          Could not link it. Please try again.
        </p>
      )}
      {!isLinked && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            // Stays focusable so focus is not lost while saving.
            aria-disabled={link.isPending}
            onClick={() => {
              if (link.isPending) return;
              link.mutate({
                path: { id: exercise.id },
                body: { catalog_id: entry.id },
              });
            }}
          >
            {link.isPending ? "Linking…" : link.isError ? "Try again" : "Link"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-11"
            disabled={link.isPending}
            onClick={() => {
              onDismiss();
              // Return to the exercise, whose heading takes focus on arrival.
              document
                .querySelector<HTMLElement>("#main-content h1")
                ?.focus({ preventScroll: true });
            }}
          >
            Not now
          </Button>
        </div>
      )}
    </section>
  );
}
