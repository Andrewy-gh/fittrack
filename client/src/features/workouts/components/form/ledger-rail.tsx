import { RestAfter } from "./rest-after";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  Clock3,
  Pause,
  Play,
  Pencil,
  Square,
  Timer,
  X,
} from "lucide-react";
import type { WorkoutExerciseInput } from "@/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  elapsed,
  effortFor,
  formatTime,
  fromSet,
  maxSeconds,
  measuredSet,
  measurementLabel,
  pauseOrResume,
  recordRest,
  type ClockControl,
  type Effort,
  type WorkoutClock,
} from "../../utils/timing";

function useSeconds(clock?: WorkoutClock) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!clock || clock.pausedAt !== undefined) return;
    // Ticks only repaint. The elapsed time survives tab suspension and reloads.
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [clock]);
  return clock ? elapsed(clock, now) : 0;
}
function cancelSet(timer: ClockControl) {
  const c = timer.clock;
  if (c?.phase.type === "active")
    timer.change({ ...c, phase: c.phase.previous ?? { type: "ready" } });
}

/** The overview and the exercise bell control the same device preference. */
export function AlertSettings({ timer }: { timer: ClockControl }) {
  const alerts = timer.alerts;
  if (!alerts) return null;
  const enabled = alerts.mode !== "off";
  return (
    <div className="text-sm">
      <div className="flex items-center gap-3">
        <label
          htmlFor="timer-alerts"
          className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 font-medium"
        >
          {enabled ? (
            <Bell className="size-5 text-primary" />
          ) : (
            <BellOff className="size-5 text-muted-foreground" />
          )}
          Timer alerts
        </label>
        {enabled && (
          <button
            type="button"
            className="min-h-11 text-muted-foreground"
            onClick={alerts.preview}
          >
            Preview sound
          </button>
        )}
        <button
          id="timer-alerts"
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={alerts.pending}
          onClick={() => void alerts.toggle()}
          className="group flex min-h-11 items-center disabled:opacity-60"
        >
          <span className="flex h-7 w-12 rounded-full bg-muted-foreground/60 p-0.5 group-aria-checked:bg-primary">
            <span className="size-6 rounded-full bg-white shadow-sm motion-safe:transition-transform group-aria-checked:translate-x-5" />
          </span>
        </button>
      </div>
      {alerts.notice && (
        <p
          role="status"
          className="text-xs text-muted-foreground"
        >
          {alerts.notice}
        </p>
      )}
    </div>
  );
}

export function WorkoutTimer({
  timer,
  overview = false,
}: {
  timer: ClockControl;
  overview?: boolean;
}) {
  const { clock, change } = timer;
  const seconds = useSeconds(clock);
  const pauseButtonRef = useRef<HTMLButtonElement>(null);
  const focusPauseOnStart = useRef(false);
  useLayoutEffect(() => {
    if (clock && !timer.saving && focusPauseOnStart.current) {
      focusPauseOnStart.current = false;
      pauseButtonRef.current?.focus();
    }
  }, [clock, timer.saving]);
  const [dialog, setDialog] = useState<"edit" | "reset" | null>(null);
  function reset() {
    setDialog(null);
    timer.reset();
  }
  function requestReset() {
    if (timer.hasTimedSets) setDialog("reset");
    else reset();
  }
  if (!clock)
    return overview ? (
      <Button
        type="button"
        variant="outline"
        disabled={timer.saving}
        onClick={() => {
          focusPauseOnStart.current = true;
          change({ origin: Date.now(), phase: { type: "ready" } });
        }}
      >
        <Timer />
        Start timer
      </Button>
    ) : null;
  const paused = clock.pausedAt !== undefined;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
      <Clock3 size={16} />
      <span aria-label="Workout time">{formatTime(seconds)}</span>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        ref={pauseButtonRef}
        aria-label={paused ? "Resume workout" : "Pause workout"}
        disabled={timer.saving}
        onClick={() => change(pauseOrResume(clock, Date.now()))}
      >
        {paused ? <Play /> : <Pause />}
      </Button>
      {paused && <span>Paused</span>}
      {overview && paused && clock.phase.type !== "active" && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={timer.saving}
            onClick={() => setDialog("edit")}
          >
            <Pencil /> Edit time
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={timer.saving}
            onClick={requestReset}
          >
            Reset timer
          </Button>
          <Dialog
            open={dialog === "reset"}
            onOpenChange={(open) => {
              if (!open) setDialog(null);
            }}
          >
            <DialogContent className="max-w-sm">
              <DialogTitle>Reset workout timer?</DialogTitle>
              <DialogDescription>
                Completed sets and recorded rest times will stay. Any current
                rest timer will stop. Workout time will only count from your
                next start.
              </DialogDescription>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={timer.saving}
                  onClick={reset}
                >
                  Reset timer
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          <Dialog
            open={dialog === "edit"}
            onOpenChange={(open) => {
              if (!open) setDialog(null);
            }}
          >
            <DialogContent className="max-w-sm">
              <DialogTitle>Workout time</DialogTitle>
              <DialogDescription>
                Enter minutes and seconds, such as 28:45, or 0:00 to reset the
                timer. Completed sets stay the same.
              </DialogDescription>
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const input = event.currentTarget.querySelector("input");
                  if (!input || clock.pausedAt === undefined) return;
                  const [minutes, remainder] = input.value
                    .split(":")
                    .map(Number);
                  if (minutes === undefined || remainder === undefined) return;
                  const total = minutes * 60 + remainder;
                  if (total === 0) return requestReset();
                  if (total > maxSeconds) {
                    input.setCustomValidity(
                      "Enter a time from 0:00 to 10080:00.",
                    );
                    input.reportValidity();
                    return;
                  }
                  const phase = clock.phase;
                  change({
                    ...clock,
                    origin: clock.pausedAt - total * 1000,
                    phase:
                      phase.type === "rest"
                        ? {
                            ...phase,
                            end: Math.max(0, phase.end + total - seconds),
                          }
                        : phase,
                  });
                  setDialog(null);
                }}
              >
                <Input
                  aria-label="Minutes and seconds"
                  pattern="[0-9]{1,5}:[0-5][0-9]"
                  required
                  defaultValue={formatTime(seconds)}
                  onChange={(event) =>
                    event.currentTarget.setCustomValidity("")
                  }
                />
                <Button type="submit">Update time</Button>
              </form>
            </DialogContent>
          </Dialog>
        </>
      )}
      {overview && clock.phase.type === "active" && (
        <div className="basis-full">
          Finish your set in {clock.phase.name} before saving.{" "}
          <button
            className="underline"
            type="button"
            onClick={() => cancelSet(timer)}
          >
            Cancel set
          </button>
        </div>
      )}
    </div>
  );
}

function describe(e: Effort) {
  if (e.kind === "lift")
    return (
      (e.weight != null ? e.weight + " lb × " : "") +
      (e.reps ? e.reps + " reps" : "Set reps")
    );
  if (e.kind === "carry" && !e.poundsPerHand) return "Set load per hand";
  return measurementLabel(e);
}
function valid(e: Effort) {
  return e.kind === "lift"
    ? e.reps > 0 && Number.isInteger(e.reps)
    : e.kind === "carry"
      ? !!e.poundsPerHand
      : true;
}

export function EffortEditor({
  initial,
  seconds,
  onSave,
  onClose,
  onRemove,
  onCloseAutoFocus,
  submit = "Update set",
  title,
}: {
  initial: Effort;
  seconds?: number | "manual" | "untimed";
  onSave: (value: Effort, seconds: number) => void;
  onClose: () => void;
  onRemove?: () => void;
  onCloseAutoFocus: (event: Event) => void;
  submit?: string;
  title: string;
}) {
  const [kind, setKind] = useState(initial.kind);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState("");
  const field = (
    label: string,
    name: string,
    value?: number,
    min = 0,
    max = 1000000,
    required = false,
    step = "any",
  ) => (
    <label className="block space-y-1 text-sm">
      {label}
      <Input
        type="number"
        inputMode={step === "1" ? "numeric" : "decimal"}
        name={name}
        min={min}
        max={max}
        step={step}
        required={required}
        defaultValue={value}
      />
    </label>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-w-sm max-h-[90dvh] overflow-y-auto"
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          // Focusing the Tracking select opens the native picker on iOS.
          event.preventDefault();
          titleRef.current?.focus();
        }}
      >
        <DialogTitle
          className="outline-none"
          ref={titleRef}
          tabIndex={-1}
        >
          {typeof seconds === "number" ? "Edit timed set" : title}
        </DialogTitle>
        <DialogDescription>
          {seconds === "untimed"
            ? "Enter the weight and reps for this set."
            : seconds === "manual"
              ? "Enter the work time and measurements for this effort."
              : seconds == null
                ? "Choose what to track. The timer records the work."
                : "Adjust the result without restarting the timer."}
        </DialogDescription>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const values = new FormData(event.currentTarget);
            const number = (name: string) => {
              const v = values.get(name);
              return v ? Number(v) : undefined;
            };
            const e: Effort = {
              kind,
              weight: number("weight"),
              reps: number("reps") ?? 0,
              warmup: values.has("warmup"),
              carryTarget: kind === "carry" ? number("carryTarget") : undefined,
              poundsPerHand: number("load"),
              distanceMeters: number("distance"),
              speedMph: number("speed"),
              gradePercent: number("grade"),
            };
            if (!valid(e)) {
              setError("Enter the required measurements.");
              return;
            }
            onSave(e, number("duration") ?? 0);
          }}
        >
          {seconds !== "untimed" && (
            <label className="block text-sm">
              Tracking
              <select
                className="mt-1 block w-full rounded-md border bg-background p-2"
                value={kind}
                onChange={(e) => {
                  const k = e.target.value;
                  if (k === "lift" || k === "carry" || k === "cardio")
                    setKind(k);
                }}
              >
                <option value="lift">Strength · reps</option>
                <option value="carry">Carry · per hand</option>
                <option value="cardio">Cardio · interval</option>
              </select>
            </label>
          )}
          <div
            className="space-y-3"
            key={kind}
          >
            {kind === "lift" ? (
              <>
                {field(
                  "Weight (lb)",
                  "weight",
                  initial.weight,
                  0,
                  999999999.9,
                  false,
                  "0.1",
                )}
                {field(
                  "Reps",
                  "reps",
                  initial.reps || undefined,
                  1,
                  1000,
                  true,
                  "1",
                )}
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="warmup"
                    defaultChecked={initial.warmup}
                  />
                  Warmup
                </label>
              </>
            ) : (
              <>
                {kind === "carry" ? (
                  <>
                    {field(
                      "Weight per hand (lb)",
                      "load",
                      initial.poundsPerHand,
                      0.1,
                      10000,
                      true,
                    )}
                    {seconds == null &&
                      field(
                        "Carry target (seconds, optional)",
                        "carryTarget",
                        initial.carryTarget,
                        1,
                        3600,
                        false,
                        "1",
                      )}
                  </>
                ) : (
                  <>
                    {field(
                      "Speed (mph, optional)",
                      "speed",
                      initial.speedMph,
                      0.01,
                      200,
                    )}
                    {field(
                      "Grade (%, optional)",
                      "grade",
                      initial.gradePercent,
                      -30,
                      100,
                    )}
                  </>
                )}
                {field(
                  "Distance (m, optional)",
                  "distance",
                  initial.distanceMeters,
                  0.01,
                )}
              </>
            )}
          </div>
          {seconds != null &&
            seconds !== "untimed" &&
            field(
              "Work time (seconds)",
              "duration",
              seconds === "manual" ? undefined : seconds,
              1,
              maxSeconds,
              true,
              "1",
            )}
          {error && <p role="alert">{error}</p>}
          <Button
            type="submit"
            className="w-full"
          >
            {seconds === "manual" && kind === "cardio"
              ? "Save Interval"
              : submit}
          </Button>
          {onRemove && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={onRemove}
            >
              Remove Set
            </Button>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

type RailProps = {
  timer: ClockControl;
  exercises: WorkoutExerciseInput[];
  index: number;
  editSet: (i: number, restoreFocus: () => void) => void;
};
export function LedgerRail({ timer, exercises, index, editSet }: RailProps) {
  const { clock, change, alerts } = timer;
  const exercise = exercises[index];
  if (!exercise) throw new RangeError("Missing timer exercise");
  const { name, sets } = exercise;
  const [next, setNext] = useState<Effort>();
  const [editing, setEditing] = useState<"next" | "start" | null>(null);
  const editorTriggerRef = useRef<HTMLButtonElement>(null);
  const currentSetButtonRef = useRef<HTMLButtonElement>(null);

  const openSet = (position: number, trigger: HTMLButtonElement) => {
    editSet(position, () => {
      (trigger.isConnected ? trigger : currentSetButtonRef.current)?.focus();
    });
  };
  const [lead, setLead] = useState(true);
  const last = sets.at(-1);
  const [rest, setRest] = useState(
    last?.timing?.restTargetSeconds ??
      (clock?.phase.type === "active" && clock.phase.exerciseIndex === index
        ? clock.phase.target
        : 90),
  );
  const time = useSeconds(clock);
  const phase = clock?.phase;
  const paused = clock?.pausedAt !== undefined;
  const active =
    phase?.type === "active" &&
    phase.name === name &&
    phase.exerciseIndex === index
      ? phase
      : undefined;
  const other = phase?.type === "active" && !active;
  const untimed = sets.findIndex((set) => !set.timing);
  const position = active?.index ?? (untimed === -1 ? sets.length : untimed);
  const planned = sets[position];
  const current =
    active?.effort ??
    (planned ? fromSet(planned) : (next ?? effortFor(name, last)));
  const restId = useId();
  const previous = active?.previous;
  const work = active ? time - active.start : 0;
  const countdown = work < 0;
  const waiting = phase?.type === "rest" ? phase : undefined;
  const rested = waiting ? Math.max(0, time - waiting.end) : 0;
  const remaining = waiting
    ? Math.max(0, Math.ceil(waiting.target - rested))
    : 0;
  const word = current.kind === "cardio" ? "interval" : "set";
  const appendLabel = (timer.generatedWorkout ? "Extra " : "Next ") + word;
  const appending = !active && !planned;

  function start(e: Effort, targetIndex = position) {
    const now = Date.now();
    const c = clock ?? { origin: now, phase: { type: "ready" } };
    const opened = elapsed(c, now);
    if (opened > maxSeconds) return;
    const start = opened + (e.kind === "carry" && lead ? 5 : 0);
    change({
      ...c,
      phase: {
        type: "active",
        name,
        exerciseIndex: index,
        index: targetIndex,
        start,
        effort: e,
        target: rest,
        previous: waiting,
      },
    });
  }
  function finish() {
    if (!clock || !active || active.index > sets.length) return;
    const end = elapsed(clock, Date.now());
    const seconds = Math.max(1, Math.round(end - active.start));
    if (end > maxSeconds) return;
    const result = measuredSet(active.effort, seconds, active.target);
    const updated = recordRest(exercises, clock, active.start);
    const currentExercise = updated[index];
    if (!currentExercise) return;
    const completed = [...currentExercise.sets];
    completed[active.index] = result;
    change(
      {
        ...clock,
        phase: {
          type: "rest",
          name,
          exerciseIndex: index,
          index: active.index,
          end,
          target: active.target,
        },
      },
      updated.map((x, i) => (i === index ? { ...x, sets: completed } : x)),
    );
    setNext(undefined);
  }
  function adjust(increment: number) {
    if (clock && waiting)
      change({
        ...clock,
        phase: {
          ...waiting,
          target: Math.min(
            3600,
            Math.max(
              0,
              (increment > 0
                ? Math.max(waiting.target, Math.ceil(rested))
                : waiting.target) + increment,
            ),
          ),
        },
      });
  }
  const restPanel = waiting && (
    <div
      className="border-l border-dashed pl-5 py-2 space-y-2"
      aria-label="Rest timer"
      role="group"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-emerald-700 dark:text-emerald-400">
          {remaining ? formatTime(remaining) + " left" : "Ready"}
        </strong>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={timer.saving || paused}
            onClick={() => adjust(-15)}
          >
            −15s
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={timer.saving || paused}
            onClick={() => adjust(15)}
          >
            +15s
          </Button>
        </div>
      </div>
      <div className="h-1 bg-muted rounded-full overflow-hidden">
        <div
          className="h-full bg-emerald-500"
          style={{
            width: (100 * remaining) / Math.max(1, waiting.target) + "%",
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {formatTime(rested)} rested · {formatTime(waiting.target)} target
        {waiting.name !== name ? " · after " + waiting.name : ""}
      </p>
    </div>
  );
  const currentSet = other ? (
    <p className="p-3 text-sm">
      Finish or cancel your set in {phase.name} first.
    </p>
  ) : (
    <div className="@container relative pl-5">
      <span className="absolute -left-[5px] top-5 size-3 rounded-full bg-primary ring-4 ring-primary/15" />
      <button
        className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 pt-3 pb-1.5 text-left @max-2xs:gap-1.5"
        type="button"
        aria-label={
          active
            ? "Edit current set"
            : planned
              ? "Edit set " + (position + 1)
              : "Edit " + appendLabel.toLowerCase()
        }
        ref={currentSetButtonRef}
        onClick={(event) => {
          if (planned && !active) {
            openSet(position, event.currentTarget);
          } else {
            editorTriggerRef.current = event.currentTarget;
            setEditing("next");
          }
        }}
      >
        <span className="text-sm font-semibold text-primary dark:text-brand-accent @max-2xs:text-[0.8125rem]">
          {appending ? appendLabel : position + 1}
        </span>
        <span className="min-w-0 flex-1 font-semibold wrap-anywhere @max-2xs:text-sm @max-2xs:tracking-tight @max-3xs:order-last @max-3xs:basis-full">
          {describe(current)}{" "}
          {current.warmup && (
            <small className="text-muted-foreground">Warmup </small>
          )}
          <Pencil className="inline size-3 text-muted-foreground" />
        </span>
        <span className="text-xl font-semibold text-primary dark:text-brand-accent @max-2xs:text-lg/6">
          {formatTime(countdown ? Math.ceil(-work) : work)}
        </span>
      </button>
      {time > maxSeconds && (
        <p role="alert">
          This workout has been open for over seven days. Cancel any active set,
          then pause and edit the time on the workout screen.
        </p>
      )}
      <div className="flex items-center flex-wrap gap-3 pt-2">
        <Button
          type="button"
          className="h-auto min-h-12 min-w-[min(9rem,100%)] max-w-full flex-wrap whitespace-normal wrap-anywhere text-base @max-[9rem]:has-[>svg]:px-1"
          disabled={timer.saving || paused || time > maxSeconds}
          variant={active ? "secondary" : "default"}
          onClick={(event) => {
            if (countdown) {
              cancelSet(timer);
              return;
            }
            if (active) {
              finish();
              return;
            }
            if (!valid(current)) {
              editorTriggerRef.current = event.currentTarget;
              setEditing("start");
              return;
            }
            start(current);
          }}
        >
          {countdown ? (
            <>
              <X />
              Cancel countdown
            </>
          ) : active ? (
            <>
              <Square />
              Finish {word}
            </>
          ) : (
            <>
              <Play />
              Start {word}
            </>
          )}
        </Button>
        {active && !countdown && (
          <button
            className="text-sm text-muted-foreground"
            type="button"
            onClick={() => cancelSet(timer)}
          >
            Cancel set
          </button>
        )}
        {current.kind === "carry" && current.carryTarget != null && (
          <span className="text-sm text-muted-foreground">
            {active && work >= current.carryTarget
              ? "Target reached"
              : active && !countdown
                ? formatTime(Math.ceil(current.carryTarget - work)) +
                  " to target"
                : formatTime(current.carryTarget) + " target"}
          </span>
        )}
        {current.kind === "carry" && !active && (
          <button
            className="text-sm text-muted-foreground"
            type="button"
            aria-pressed={lead}
            onClick={() => setLead(!lead)}
          >
            5s lead-in {lead ? "on" : "off"}
          </button>
        )}
      </div>
    </div>
  );
  const currentPanel = (
    <>
      {restPanel}
      {currentSet}
    </>
  );
  return (
    <section
      aria-label="Set timer"
      className="space-y-3 tabular-nums"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-lg">Today's Sets</h2>
        <div className="flex flex-wrap items-center gap-1">
          {alerts && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Timer alerts"
              aria-pressed={alerts.mode !== "off"}
              disabled={alerts.pending}
              onClick={() => void alerts.toggle()}
            >
              {alerts.mode === "off" ? (
                <BellOff className="size-5 text-muted-foreground" />
              ) : (
                <Bell className="size-5 text-primary" />
              )}
            </Button>
          )}
          <WorkoutTimer timer={timer} />
        </div>
      </div>
      {alerts?.notice && (
        <p
          role="status"
          className="text-xs text-muted-foreground"
        >
          {alerts.notice}
        </p>
      )}
      <div className="ml-2">
        {sets.some((set) => set.timing) && (
          <div className="text-right text-xs font-medium text-muted-foreground">
            Rest after
          </div>
        )}
        {sets.map((set, i) =>
          !other && position === i ? (
            <div key={i}>{currentPanel}</div>
          ) : (
            <div
              key={i}
              className="@container relative border-l flex items-center pl-5 gap-2"
            >
              <span className="absolute -left-1 size-2 rounded-full bg-muted-foreground ring-4 ring-background" />
              <button
                type="button"
                className={
                  set.timing
                    ? "grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-3 text-left @max-[14rem]:grid-cols-[auto_minmax(0,1fr)] @max-[14rem]:[&>:last-child]:col-span-full @[22rem]:flex"
                    : "flex min-w-0 flex-1 items-center gap-2 py-3 text-left"
                }
                aria-describedby={set.timing ? `${restId}-${i}` : undefined}
                aria-label={"Edit set " + (i + 1)}
                disabled={phase?.type === "active" && !set.timing}
                onClick={(event) => openSet(i, event.currentTarget)}
              >
                <span className="text-sm text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 font-medium flex-1 wrap-anywhere">
                  {describe(fromSet(set))}
                  {set.setType === "warmup" && (
                    <small className="ml-2 inline-block text-muted-foreground">
                      Warmup
                    </small>
                  )}
                </span>
                {set.timing && (
                  <span className="col-start-2 row-start-2 text-sm text-muted-foreground">
                    {formatTime(set.timing.seconds)} work
                  </span>
                )}
                {set.timing && (
                  <RestAfter
                    id={`${restId}-${i}`}
                    seconds={
                      set.timing?.restSeconds ??
                      (previous?.exerciseIndex === index &&
                      previous.index === i &&
                      !countdown &&
                      active
                        ? Math.round(active.start - previous.end)
                        : undefined)
                    }
                  />
                )}
              </button>
              {!set.timing && !active && !other && valid(fromSet(set)) && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={"Time set " + (i + 1)}
                  disabled={timer.saving || paused || time > maxSeconds}
                  onClick={() => start(fromSet(set), i)}
                >
                  <Timer />
                </Button>
              )}
            </div>
          ),
        )}
        {(other || position === sets.length) && currentPanel}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-3 text-sm text-muted-foreground">
        <span>
          {sets.length} {sets.length === 1 ? "set" : "sets"} ·{" "}
          {formatTime(
            sets.reduce((sum, s) => sum + (s.timing?.seconds ?? 0), 0),
          )}{" "}
          work
        </span>
        <label className="flex flex-wrap items-center gap-1">
          <Clock3 size={15} />
          Rest target
          <select
            className="bg-background p-1"
            aria-label="Rest target"
            value={active?.target ?? rest}
            onChange={(e) => {
              const target = Number(e.target.value);
              setRest(target);
              if (clock && active)
                change({ ...clock, phase: { ...active, target } });
            }}
          >
            {[30, 45, 60, 90, 120, 150, 180, 240, 300].map((s) => (
              <option
                key={s}
                value={s}
              >
                {formatTime(s)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {editing !== null && (
        <EffortEditor
          initial={current}
          title={active ? `Edit set ${position + 1}` : appendLabel}
          submit={editing === "start" ? "Start timer" : "Update set"}
          onClose={() => setEditing(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = editorTriggerRef.current;
            (trigger?.isConnected && !trigger.disabled
              ? trigger
              : currentSetButtonRef.current
            )?.focus();
          }}
          onSave={(e) => {
            if (editing === "start") start(e);
            else if (clock && active)
              change({ ...clock, phase: { ...active, effort: e } });
            else setNext(e);
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}
