import { useRef, useState } from "react";
import {
  targetSummary,
  useExerciseTargets,
  useSaveTarget,
} from "@/features/exercises/api/targets";
import type { AssistantTarget } from "@/client/types.gen";
import { Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  beginExerciseGoalEdit,
  getExerciseGoalSummary,
  saveExerciseGoalEdit,
  validateExerciseGoalFields,
  type GoalScope,
} from "@/features/exercises/utils/exercise-goals";

type Sync = {
  target?: AssistantTarget;
  save: (target: AssistantTarget) => Promise<AssistantTarget>;
  pending: boolean;
  checking: boolean;
  retry?: () => void;
};
type Props = {
  sync?: Sync;
  scope: GoalScope;
  exerciseId: number;
  exerciseName: string;
};

export function AccountGoalsCard(props: Props & { userId: string }) {
  const query = useExerciseTargets(props.userId);
  const save = useSaveTarget(props.userId, props.exerciseId);
  const target = query.data?.find((t) => t.exerciseId === props.exerciseId);
  return (
    <ExerciseGoalsCard
      {...props}
      sync={{
        target,
        save: save.mutateAsync,
        pending: save.isPending,
        checking: query.isFetching,
        retry:
          query.isError || query.isPaused
            ? () => void query.refetch()
            : undefined,
      }}
    />
  );
}

/** Reset all local editor state synchronously when the account or exercise changes. */
export function ExerciseGoalsCard(props: Props) {
  const scopeKey =
    props.scope.kind === "account"
      ? JSON.stringify(["account", props.scope.id])
      : JSON.stringify(["demo", props.scope.identity]);
  return (
    <GoalCard
      key={JSON.stringify([scopeKey, props.exerciseId, props.exerciseName])}
      {...props}
    />
  );
}

function GoalCard({ scope, exerciseId, exerciseName, sync }: Props) {
  const lookup = { exerciseId, exerciseName };
  const [edit, setEdit] =
    useState<ReturnType<typeof beginExerciseGoalEdit>>(null);
  const [weight, setWeight] = useState("");
  const [reps, setReps] = useState("");
  const [frequency, setFrequency] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<
    ReturnType<typeof validateExerciseGoalFields>
  >({ weight: undefined, reps: undefined, frequency: undefined });
  const opener = useRef<HTMLButtonElement>(null);
  const [revision, setRevision] = useState(0);
  void revision;
  const localSummary = getExerciseGoalSummary(scope, lookup);
  const summary = sync?.target ? targetSummary(sync.target) : localSummary;
  const version = useRef(0);
  // Refreshes must not discard an open draft. Save checks the original version.
  if (!edit && sync?.checking) {
    return (
      <Card
        role="status"
        aria-label="Loading goals"
      >
        <CardContent>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-36" />
              <Skeleton className="h-4 w-56" />
            </div>
            <Skeleton className="h-8 w-14" />
          </div>
        </CardContent>
      </Card>
    );
  }
  if (!edit && sync?.retry)
    return (
      <p role="alert">
        Couldn't load account goals.{" "}
        <Button
          variant="outline"
          onClick={sync.retry}
        >
          Try again
        </Button>
      </p>
    );

  const snapshotFor = (unit?: "kg" | "lb") => {
    const t = sync?.target;
    if (!sync || (!t && localSummary))
      return beginExerciseGoalEdit(scope, lookup, unit);
    const original = t?.unit === "kg" ? "kg" : "lb";
    const selected: "kg" | "lb" = unit ?? original;
    const amount = t?.weight;
    const converted =
      amount == null
        ? ""
        : String(
            original === selected
              ? amount
              : Number(
                  (original === "lb"
                    ? amount * 0.45359237
                    : amount / 0.45359237
                  ).toPrecision(6),
                ),
          );
    return {
      key: "account",
      raw: String(t?.version ?? 0),
      epoch: null,
      goal: {},
      unit: selected,
      weight: converted,
      reps: String(t?.reps ?? ""),
      frequency: String(t?.frequency ?? ""),
    };
  };

  function open() {
    version.current = sync?.target?.version ?? 0;
    const snapshot = snapshotFor();
    if (!snapshot) {
      setMessage(
        "Goals are unavailable. Allow site storage or free device space, then try again.",
      );
      return;
    }
    setWeight(snapshot.weight);
    setReps(snapshot.reps);
    setFrequency(snapshot.frequency);
    setMessage("");
    setErrors({ weight: undefined, reps: undefined, frequency: undefined });
    setEdit(snapshot);
  }

  return (
    <>
      <Card>
        <CardContent>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <Target
                  className="h-4 w-4 text-muted-foreground"
                  aria-hidden="true"
                />{" "}
                Simple Goals
              </div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums">
                {summary ?? "No goal set"}
              </div>
              <p className="text-xs text-muted-foreground">
                {sync
                  ? sync.target
                    ? "Saved to your account. Only assistants with profile access can read these goals."
                    : localSummary
                      ? "On this device only. Review and save to sync this goal to your account."
                      : "New goals sync to your account."
                  : "Saved on this device only. Sign in to sync goals across devices."}
                {sync?.target && localSummary && localSummary !== summary && (
                  <span className="block">
                    Earlier device goal: {localSummary}. Your account goal takes
                    priority.
                  </span>
                )}
              </p>
              {message && !edit && (
                <p
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {message}
                </p>
              )}
            </div>
            <Button
              size="sm"
              variant="outline"
              ref={opener}
              onClick={open}
            >
              {summary ? "Edit" : "Set"}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Dialog
        open={!!edit}
        onOpenChange={(open) => {
          if (!open) setEdit(null);
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Exercise Goals</DialogTitle>
            <DialogDescription>
              {sync
                ? "Weight and reps apply to one working set. Weekly frequency counts distinct training days. Clear all fields to remove this goal from your account."
                : "Keep goals lightweight. Add only the targets you actually use."}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!edit || sync?.pending) return;
              const nextErrors = validateExerciseGoalFields(
                { weight, reps, frequency },
                edit.unit,
              );
              setErrors(nextErrors);
              if (sync) {
                if (Object.values(nextErrors).some(Boolean)) return;
                if (version.current !== (sync.target?.version ?? 0)) {
                  setMessage("This goal changed. Close and reopen the editor.");
                  return;
                }
                try {
                  await sync.save({
                    unit: edit.unit,
                    weight: weight.trim() ? Number(weight) : undefined,
                    reps: reps.trim() ? Number(reps) : undefined,
                    frequency: frequency.trim() ? Number(frequency) : undefined,
                    version: version.current,
                  });
                  setEdit(null);
                  setMessage("");
                } catch {
                  setMessage(
                    "Couldn't save this version. Check your connection and reopen the editor if the goal changed.",
                  );
                }
                return;
              }
              const result = saveExerciseGoalEdit(scope, lookup, edit, {
                weight,
                reps,
                frequency,
              });
              if (result === "ok") {
                setRevision((value) => value + 1);
                setEdit(null);
                setMessage("");
              } else {
                setMessage(
                  result === "invalid"
                    ? "Correct the highlighted fields."
                    : result === "stale"
                      ? "This goal changed. Close and reopen the editor."
                      : "Could not save. Allow site storage or free device space, then retry; your draft is still here.",
                );
              }
            }}
          >
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label htmlFor="goal-unit">Weight unit</Label>
                <select
                  id="goal-unit"
                  className="flex h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={edit?.unit}
                  onChange={(event) => {
                    const next = event.target.value === "kg" ? "kg" : "lb";
                    if (
                      !edit ||
                      weight !== edit.weight ||
                      reps !== edit.reps ||
                      frequency !== edit.frequency
                    ) {
                      setMessage(
                        "Save or discard your changes before switching units.",
                      );
                      return;
                    }
                    // Never replace an existing snapshot with a newer write from another editor.
                    const snapshot = snapshotFor(next);
                    if (
                      !snapshot ||
                      snapshot.key !== edit.key ||
                      snapshot.raw !== edit.raw ||
                      snapshot.epoch !== edit.epoch
                    ) {
                      setEdit(null);
                      setMessage("This goal changed. Reopen the editor.");
                      return;
                    }
                    setEdit(snapshot);
                    setWeight(snapshot.weight);
                    setMessage("");
                  }}
                >
                  <option value="lb">lb</option>
                  <option value="kg">kg</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="exercise-goal-weight">
                  Target Weight ({edit?.unit})
                </Label>
                <Input
                  id="exercise-goal-weight"
                  inputMode="decimal"
                  aria-invalid={!!errors.weight}
                  aria-describedby={
                    errors.weight ? "goal-weight-error" : undefined
                  }
                  value={weight}
                  onChange={(event) => setWeight(event.target.value)}
                />
                {errors.weight && (
                  <p
                    id="goal-weight-error"
                    role="alert"
                  >
                    {errors.weight}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="exercise-goal-reps">Target Reps</Label>
                <Input
                  id="exercise-goal-reps"
                  inputMode="numeric"
                  aria-invalid={!!errors.reps}
                  aria-describedby={errors.reps ? "goal-reps-error" : undefined}
                  value={reps}
                  onChange={(event) => setReps(event.target.value)}
                />
                {errors.reps && (
                  <p
                    id="goal-reps-error"
                    role="alert"
                  >
                    {errors.reps}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="exercise-goal-frequency">
                  Weekly Frequency
                </Label>
                <Input
                  id="exercise-goal-frequency"
                  inputMode="numeric"
                  aria-invalid={!!errors.frequency}
                  aria-describedby={
                    errors.frequency ? "goal-frequency-error" : undefined
                  }
                  value={frequency}
                  onChange={(event) => setFrequency(event.target.value)}
                />
                {errors.frequency && (
                  <p
                    id="goal-frequency-error"
                    role="alert"
                  >
                    {errors.frequency}
                  </p>
                )}
              </div>
              {message && (
                <p
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {message}
                </p>
              )}
            </div>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEdit(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={sync?.pending}
              >
                {sync ? (sync.pending ? "Saving…" : "Save to account") : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
