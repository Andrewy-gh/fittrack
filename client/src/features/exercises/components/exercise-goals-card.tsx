import { useRef, useState } from "react";
import { Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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

type Props = { scope: GoalScope; exerciseId: number; exerciseName: string };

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

function GoalCard({ scope, exerciseId, exerciseName }: Props) {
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
  const summary = getExerciseGoalSummary(scope, lookup);

  function open() {
    const snapshot = beginExerciseGoalEdit(scope, lookup);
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
        <CardContent className="pt-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <Target className="h-4 w-4 text-primary" /> Simple Goals
              </div>
              <div className="text-2xl font-semibold tracking-tight">
                {summary ?? "No goal set"}
              </div>
              <p className="text-xs text-muted-foreground">
                Goals stay on this device. Earlier goals cannot be safely
                associated with an account; recreate any targets you know.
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
              Keep goals lightweight. Add only the targets you actually use.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="goal-unit">Weight unit</Label>
              <select
                id="goal-unit"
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
                  const snapshot = beginExerciseGoalEdit(scope, lookup, next);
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
              <Label htmlFor="exercise-goal-frequency">Weekly Frequency</Label>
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
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEdit(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (!edit) return;
                const nextErrors = validateExerciseGoalFields(
                  { weight, reps, frequency },
                  edit.unit,
                );
                setErrors(nextErrors);
                const result = saveExerciseGoalEdit(scope, lookup, edit, {
                  weight,
                  reps,
                  frequency,
                });
                if (result === "ok") {
                  setRevision((value) => value + 1);
                  setEdit(null);
                  setMessage("");
                } else
                  setMessage(
                    result === "invalid"
                      ? "Correct the highlighted fields."
                      : result === "stale"
                        ? "This goal changed. Close and reopen the editor."
                        : "Could not save. Allow site storage or free device space, then retry; your draft is still here.",
                  );
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
