import { BookMarked } from "lucide-react";
import type { ExercisecatalogEntry } from "@/client";

/**
 * Equipment and the catalog mark for one of the user's exercises. They are
 * separate, so an unlinked exercise can show equipment without implying a link.
 */
export function ExerciseMarks({
  isLinked,
  entry,
}: {
  isLinked: boolean;
  entry?: ExercisecatalogEntry;
}) {
  if (!isLinked) return null;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm font-normal text-muted-foreground">
      {entry && (
        <span className="inline-block first-letter:uppercase">
          {entry.equipment}
        </span>
      )}
      <span className="inline-flex items-center gap-1">
        <BookMarked
          aria-hidden="true"
          className="size-3.5 shrink-0"
        />
        Catalog
      </span>
    </span>
  );
}
