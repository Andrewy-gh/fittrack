import { withForm } from "@/hooks/form";
import { EffortEditor, LedgerRail } from "./ledger-rail";
import {
  type ClockControl,
  effortFor,
  measuredSet,
  workLabel,
} from "../../utils/timing";
import { RestDivider } from "../rest-divider";
import { useState } from "react";
import { AddSetDialog } from "@/features/workouts/components/form/add-set-dialog";
import { ChevronLeft, Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { MOCK_VALUES } from "@/features/workouts/components/form/form-options";
import { formatWeight } from "@/lib/utils";
import { shouldDiscardNewExerciseAfterSetRemoval } from "./workout-form-helpers";

type ExerciseScreenProps = {
  exerciseIndex: number;
  onBack: () => void;
};

type WorkoutSet = (typeof MOCK_VALUES)["exercises"][number]["sets"][number];

type SetDialogState =
  | {
      kind: "existing";
      setIndex: number;
      initialSet: WorkoutSet;
    }
  | {
      kind: "new";
      setIndex: number;
    };

// MARK: Header
export const ExerciseHeader = withForm({
  defaultValues: MOCK_VALUES,
  // SAFETY: TanStack withForm spreads this empty defaults object before the props
  // supplied by every ExerciseHeader caller, so it is only a type witness for the generic.
  props: {} as ExerciseScreenProps,
  render: function Render({ form, exerciseIndex, onBack }) {
    return (
      <div className="flex items-center gap-4 pt-6 pb-2">
        <button
          onClick={onBack}
          aria-label="Back"
          className="relative shrink-0 cursor-pointer after:absolute after:-inset-2.5"
        >
          <ChevronLeft className="text-primary" />
        </button>
        <form.AppField
          name={`exercises[${exerciseIndex}].name`}
          children={(field) => (
            <h1 className="min-w-0 text-2xl font-bold tracking-tight text-foreground [overflow-wrap:anywhere]">
              {field.state.value}
            </h1>
          )}
        />
      </div>
    );
  },
});

export const ExerciseSets = withForm({
  defaultValues: MOCK_VALUES,
  // SAFETY: TanStack withForm spreads this empty defaults object before the props
  // supplied by every ExerciseSets caller, so it is only a type witness for the generic.
  props: {} as Pick<ExerciseScreenProps, "exerciseIndex"> & {
    timer?: ClockControl;
    isNewExercise?: boolean;
    onDiscardNewExercise?: () => void;
  },
  render: function Render({
    form,
    exerciseIndex,
    isNewExercise,
    onDiscardNewExercise,
    timer,
  }) {
    const [dialogState, setDialogState] = useState<SetDialogState | null>(null);
    const [addingTimed, setAddingTimed] = useState(false);

    return (
      <form.AppField
        name={`exercises[${exerciseIndex}].sets`}
        mode="array"
        children={(setsField) => {
          const sets = setsField.state.value || [];
          const name = form.state.values.exercises[exerciseIndex]?.name ?? "";
          const newestFirst = [...sets].reverse();
          const lastSet = newestFirst.find((set) => (set.reps ?? 0) > 0);
          // A lift, even a timed one, has no interval or carry measurements.
          // For custom names, follow the last non-lift tracking choice.
          const inferred = effortFor(name);
          const lastTimed = newestFirst.find(
            ({ timing }) =>
              timing &&
              (inferred.kind === "lift"
                ? timing.kind !== "lift"
                : timing.kind === inferred.kind),
          );
          const next = lastTimed ? effortFor(name, lastTimed) : inferred;
          const interval = next.kind === "cardio";
          const preferTimed = next.kind !== "lift";
          const timedLabel = interval ? "Add Interval" : "Add Timed Set";

          const addTimedSet = () => setAddingTimed(true);
          const addSet = () => {
            const setIndex = sets.length;
            setsField.pushValue({ weight: 0, reps: 0, setType: "working" });
            setDialogState({ kind: "new", setIndex });
          };

          const removeSet = (setIndex: number) => {
            const shouldDiscardExercise =
              shouldDiscardNewExerciseAfterSetRemoval(
                isNewExercise,
                setsField.state.value?.length ?? 0,
              );
            const c = timer?.clock;
            if (
              c?.phase.type === "rest" &&
              c.phase.exerciseIndex === exerciseIndex &&
              setIndex <= c.phase.index
            ) {
              timer?.change({
                ...c,
                phase:
                  setIndex === c.phase.index
                    ? { type: "ready" }
                    : { ...c.phase, index: c.phase.index - 1 },
              });
            }
            setsField.removeValue(setIndex);
            setDialogState(null);
            if (shouldDiscardExercise) {
              onDiscardNewExercise?.();
            }
          };

          const discardDialogChanges = (
            setIndex: number,
            openDialog: SetDialogState,
          ) => {
            if (openDialog.kind === "new") {
              removeSet(setIndex);
              return;
            }

            const currentSets = setsField.state.value ?? [];
            setsField.handleChange(
              currentSets.map((currentSet, currentSetIndex) =>
                currentSetIndex === setIndex
                  ? openDialog.initialSet
                  : currentSet,
              ),
            );
            setDialogState(null);
          };

          return (
            // MARK: Stats
            <>
              {timer ? (
                <form.Subscribe selector={(state) => state.values.exercises}>
                  {(exercises) =>
                    exercises[exerciseIndex] && (
                      <LedgerRail
                        key={exerciseIndex}
                        timer={timer}
                        exercises={exercises}
                        index={exerciseIndex}
                        editSet={(i) =>
                          setDialogState({
                            kind: "existing",
                            setIndex: i,
                            initialSet: { ...exercises[exerciseIndex].sets[i] },
                          })
                        }
                      />
                    )
                  }
                </form.Subscribe>
              ) : (
                <h2 className="font-semibold text-xl tracking-tight text-foreground mb-4">
                  {interval ? "Intervals" : "Sets"}
                </h2>
              )}
              {addingTimed && (
                <EffortEditor
                  initial={
                    next.kind === "lift" ? { ...next, kind: "cardio" } : next
                  }
                  seconds="manual"
                  title={timedLabel}
                  submit="Save Set"
                  onSave={(effort, duration) => {
                    setsField.pushValue(
                      measuredSet(
                        effort,
                        duration,
                        lastTimed?.timing?.restTargetSeconds ?? 90,
                      ),
                    );
                    setAddingTimed(false);
                  }}
                  onClose={() => setAddingTimed(false)}
                />
              )}
              {/* Sets List */}
              <div>
                <div className="space-y-3">
                  {sets.map((set, setIndex) => {
                    // MARK: Dialog
                    const isDialogOpen = dialogState?.setIndex === setIndex;
                    if (isDialogOpen && set.timing) {
                      const timing = set.timing;
                      return (
                        <EffortEditor
                          key={setIndex}
                          initial={{
                            ...effortFor("", set),
                            warmup: set.setType === "warmup",
                          }}
                          seconds={timing.seconds}
                          onSave={(e, duration) => {
                            setsField.replaceValue(
                              setIndex,
                              measuredSet(
                                e,
                                duration,
                                timing.restTargetSeconds,
                                timing.restSeconds,
                              ),
                            );
                            setDialogState(null);
                          }}
                          onRemove={
                            timer?.clock?.phase.type === "active"
                              ? undefined
                              : () => removeSet(setIndex)
                          }
                          onClose={() => setDialogState(null)}
                        />
                      );
                    }
                    if (isDialogOpen) {
                      return (
                        <AddSetDialog
                          kind={dialogState.kind}
                          key={`exercises[${exerciseIndex}].sets[${setIndex}]`}
                          form={form}
                          exerciseIndex={exerciseIndex}
                          setIndex={setIndex}
                          onSaveSet={() => {
                            setDialogState(null);
                          }}
                          onClose={() => {
                            discardDialogChanges(setIndex, dialogState);
                          }}
                          onDiscardInvalidSet={() => {
                            discardDialogChanges(setIndex, dialogState);
                          }}
                          onRemoveSet={() => {
                            removeSet(setIndex);
                          }}
                        />
                      );
                    }
                    if (timer) return null;
                    return (
                      // MARK: Set Cards
                      <div key={setIndex}>
                        <Card
                          asChild
                          className="border border-border bg-card p-4 shadow-sm"
                        >
                          <button
                            type="button"
                            aria-label={`Edit set ${setIndex + 1}`}
                            data-testid="exercise-card"
                            className="w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            onClick={() => {
                              setDialogState({
                                kind: "existing",
                                setIndex,
                                initialSet: { ...set },
                              });
                            }}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-4">
                                <div className="font-bold text-lg">
                                  #{setIndex + 1}
                                </div>
                                <div>
                                  <span
                                    className={`px-3 py-1 rounded-full text-xs font-medium ${
                                      set.setType === "working"
                                        ? "bg-primary/20 text-primary"
                                        : "bg-muted text-muted-foreground"
                                    }`}
                                  >
                                    {set.setType}
                                  </span>
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-card-foreground font-bold text-lg">
                                  {set.setType !== "timed" && (
                                    <>
                                      {formatWeight(set.weight)}lb &#215;{" "}
                                      {set.reps}
                                    </>
                                  )}
                                  {set.timing && (
                                    <div className="text-sm">
                                      {workLabel(set.timing)}
                                    </div>
                                  )}
                                </div>
                                <div className="font-semibold text-sm tracking-tight uppercase text-muted-foreground">
                                  {set.setType !== "timed" && (
                                    <>
                                      {set.weight &&
                                        set.reps &&
                                        formatWeight(
                                          set.weight * set.reps,
                                        )}{" "}
                                      volume
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </button>
                        </Card>
                        <RestDivider
                          seconds={set.timing?.restSeconds}
                          lastInGroup={setIndex === sets.length - 1}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
              {!timer && (
                <div className="pt-4 flex flex-wrap items-stretch gap-2">
                  <Button
                    type="button"
                    className="flex-1 py-4 text-base font-semibold"
                    onClick={preferTimed ? addTimedSet : addSet}
                  >
                    <Plus className="w-5 h-5 mr-2" />
                    {preferTimed ? timedLabel : "Add Set"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={preferTimed ? addSet : addTimedSet}
                  >
                    {preferTimed ? "Add Set" : timedLabel}
                  </Button>
                  {lastSet ? (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label="Repeat last set"
                      title="Repeat last set"
                      data-testid="repeat-set"
                      className="h-auto w-12 shrink-0 px-0"
                      onClick={() => {
                        setsField.pushValue({
                          reps: lastSet.reps,
                          weight: lastSet.weight,
                          setType: lastSet.setType,
                        });
                      }}
                    >
                      <Repeat className="w-5 h-5" />
                    </Button>
                  ) : null}
                </div>
              )}
            </>
          );
        }}
      />
    );
  },
});

// MARK: Exercise Screen
export function ExerciseScreen({
  header,
  contextPanel,
  recentSets,
  sets,
}: {
  header: React.ReactNode;
  contextPanel?: React.ReactNode;
  recentSets?: React.ReactNode;
  sets: React.ReactNode;
}) {
  return (
    <div className="min-h-screen">
      <div className="px-4 pb-8">
        <div className="max-w-md mx-auto space-y-6">
          {header}
          {sets}
          {contextPanel}
          {recentSets}
        </div>
      </div>
    </div>
  );
}
