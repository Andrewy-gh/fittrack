import { Button } from "@/components/ui/button";
import type {
  AIWorkoutDraft,
  AIWorkoutSetInput,
} from "@/features/chat/api/ai-chat";
import { cn } from "@/lib/utils";

/** Save/open state for a structured workout draft card. */
export type ChatWorkoutDraftSaveState =
  | { readonly status: "idle" }
  | { readonly status: "saving" }
  | { readonly status: "saved" }
  | {
      readonly status: "savedWithWorkout";
      readonly workoutId: number;
      readonly onOpenSavedWorkout: () => void;
    };

type ChatWorkoutDraftCardProps = {
  readonly draft: AIWorkoutDraft;
  readonly saveState: ChatWorkoutDraftSaveState;
  readonly onSave: () => void;
  readonly onEdit: () => void;
  readonly className?: string;
};

export function ChatWorkoutDraftCard({
  draft,
  saveState,
  onSave,
  onEdit,
  className,
}: ChatWorkoutDraftCardProps) {
  const totalSets = draft.exercises.reduce(
    (count, exercise) => count + exercise.sets.length,
    0,
  );
  const isSaving = saveState.status === "saving";
  const isSaved =
    saveState.status === "saved" || saveState.status === "savedWithWorkout";

  return (
    <div className={cn("border-t border-border pt-4", className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold">Workout draft</h2>
            {draft.unsupportedRecommendations && !isSaved ? (
              <p className="text-sm text-muted-foreground">
                You can log this older draft as shown, but you can’t edit it
                here.
              </p>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {[
              formatWorkoutDate(draft.date),
              draft.workoutFocus
                ? labelizeWorkoutFocus(draft.workoutFocus)
                : null,
              `${draft.exercises.length} exercise${draft.exercises.length === 1 ? "" : "s"}`,
              `${totalSets} set${totalSets === 1 ? "" : "s"}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:items-end">
          <Button
            type="button"
            onClick={draft.unsupportedRecommendations ? onSave : onEdit}
            disabled={isSaving || isSaved}
          >
            {isSaved
              ? "Saved"
              : isSaving
                ? "Saving..."
                : draft.unsupportedRecommendations
                  ? "Log as shown"
                  : "Open workout draft"}
          </Button>
          {saveState.status === "savedWithWorkout" ? (
            <Button
              type="button"
              variant="outline"
              onClick={saveState.onOpenSavedWorkout}
            >
              Open saved workout
            </Button>
          ) : null}
        </div>
      </div>

      <ol className="mt-4 divide-y divide-border">
        {draft.exercises.map((exercise, exerciseIndex) => (
          <li
            key={`${exercise.name}-${exerciseIndex}`}
            className="py-3"
          >
            <div className="flex items-start justify-between gap-3">
              <p className="font-medium text-foreground">
                {exerciseIndex + 1}. {exercise.name}
              </p>
              <p className="shrink-0 text-xs text-muted-foreground">
                {exercise.sets.length} set
                {exercise.sets.length === 1 ? "" : "s"}
              </p>
            </div>
            <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
              {exercise.sets.map((set, setIndex) => (
                <li key={setIndex}>{formatWorkoutSet(set)}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>

      {draft.notes ? (
        <div className="border-t border-border pt-3">
          <p className="text-sm font-medium">Notes</p>
          <p className="mt-1 text-sm leading-relaxed text-foreground">
            {draft.notes}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function formatWorkoutDate(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function labelizeWorkoutFocus(value: string): string {
  return value
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function formatWorkoutSet(set: AIWorkoutSetInput): string {
  const label = set.setType === "warmup" ? "Warm-up" : "Working";
  const weight =
    set.weight === undefined ? "" : ` @ ${formatWeight(set.weight)}`;
  return `${label}: ${set.reps} reps${weight}`;
}

function formatWeight(value: number): string {
  return Number.isInteger(value) ? `${value} lb` : `${value.toFixed(1)} lb`;
}
