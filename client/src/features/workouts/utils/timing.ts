import type {
  SettimingTiming as Timing,
  WorkoutSetInput,
  WorkoutExerciseInput,
  WorkoutCreateWorkoutHttpBody,
} from "@/client";
import * as v from "valibot";

export const maxSeconds = 604800;
const seconds = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(maxSeconds),
);
const kind = v.picklist(["lift", "carry", "cardio"]);
export const timingSchema = v.object({
  kind,
  seconds: v.pipe(seconds, v.minValue(1)),
  restSeconds: v.optional(seconds),
  restTargetSeconds: v.pipe(seconds, v.minValue(1), v.maxValue(3600)),
  poundsPerHand: v.optional(v.number()),
  distanceMeters: v.optional(v.number()),
  speedMph: v.optional(v.number()),
  gradePercent: v.optional(v.number()),
});

const effortSchema = v.object({
  carryTarget: v.optional(v.pipe(seconds, v.minValue(1), v.maxValue(3600))),
  kind,
  weight: v.optional(v.number()),
  reps: v.number(),
  warmup: v.boolean(),
  poundsPerHand: v.optional(v.number()),
  distanceMeters: v.optional(v.number()),
  speedMph: v.optional(v.number()),
  gradePercent: v.optional(v.number()),
});
export type Effort = v.InferOutput<typeof effortSchema>;
const source = {
  exerciseIndex: v.pipe(v.number(), v.integer(), v.minValue(0)),
  name: v.string(),
  index: v.pipe(v.number(), v.integer(), v.minValue(0)),
};
// The draft owns one clock across screens. Only completed measurements go to the API.
const restPhase = v.object({
  type: v.literal("rest"),
  ...source,
  end: v.number(),
  target: seconds,
});
export const clockSchema = v.object({
  origin: v.number(),
  pausedAt: v.optional(v.number()),
  phase: v.variant("type", [
    v.object({ type: v.literal("ready") }),
    v.object({
      type: v.literal("active"),
      ...source,
      start: v.number(),
      effort: effortSchema,
      target: seconds,
      previous: v.optional(restPhase),
    }),
    restPhase,
  ]),
});
export type WorkoutClock = v.InferOutput<typeof clockSchema>;
export type ClockControl = {
  alerts?: import("../hooks/use-workout-alerts").WorkoutAlerts;
  generatedWorkout: boolean;
  saving: boolean;
  hasTimedSets: boolean;
  reset: () => void;
  clock: WorkoutClock | undefined;
  change: (value: WorkoutClock, exercises?: WorkoutExerciseInput[]) => void;
};
export const formatTime = (n: number) => {
  const s = Math.max(0, Math.floor(n));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
export function elapsed(clock: WorkoutClock, now: number) {
  return Math.max(0, ((clock.pausedAt ?? now) - clock.origin) / 1000);
}
export function withWorkoutTime(
  values: WorkoutCreateWorkoutHttpBody,
  clock?: WorkoutClock,
) {
  if (!clock) return values;
  return {
    ...values,
    durationSeconds: Math.max(1, Math.round(elapsed(clock, Date.now()))),
  };
}

export function pauseOrResume(clock: WorkoutClock, now: number): WorkoutClock {
  return clock.pausedAt === undefined
    ? { ...clock, pausedAt: now }
    : {
        ...clock,
        pausedAt: undefined,
        origin: clock.origin + now - clock.pausedAt,
      };
}

export function measurementLabel(
  t: Omit<Timing, "seconds" | "restTargetSeconds">,
) {
  if (t.kind === "carry")
    return (
      t.poundsPerHand +
      " lb/hand" +
      (t.distanceMeters ? " · " + t.distanceMeters + " m" : "")
    );
  if (t.kind === "cardio")
    return (
      [
        t.speedMph && t.speedMph + " mph",
        t.gradePercent != null ? t.gradePercent + "% grade" : null,
        t.distanceMeters && t.distanceMeters + " m",
      ]
        .filter(Boolean)
        .join(" · ") || "Cardio"
    );
  return "Lift";
}

export function workLabel(t: Timing) {
  return [
    t.kind !== "lift" && measurementLabel(t),
    formatTime(t.seconds) + " work",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function effortFor(name: string, last?: WorkoutSetInput): Effort {
  const timing = last?.timing;
  const mode =
    timing?.kind ??
    (last
      ? "lift"
      : /farmer|loaded carry|suitcase carry/i.test(name)
        ? "carry"
        : /treadmill|cardio|cycling|running|stationary bike|elliptical|stairmaster/i.test(
              name,
            )
          ? "cardio"
          : "lift");
  return {
    kind: mode,
    weight: last?.weight ?? undefined,
    reps: last?.reps || 0,
    warmup: false,
    poundsPerHand: timing?.poundsPerHand,
    distanceMeters: timing?.distanceMeters,
    speedMph: timing?.speedMph,
    gradePercent: timing?.gradePercent,
  };
}

export function fromSet(set: WorkoutSetInput): Effort {
  return { ...effortFor("", set), warmup: set.setType === "warmup" };
}

export function liftSet(e: Effort): WorkoutSetInput {
  return {
    weight: e.weight,
    reps: e.reps,
    setType: e.warmup ? "warmup" : "working",
  };
}

export function measuredSet(
  e: Effort,
  duration: number,
  target: number,
  restSeconds?: number,
): WorkoutSetInput {
  const timing = { seconds: duration, restTargetSeconds: target, restSeconds };
  if (e.kind === "lift")
    return {
      ...liftSet(e),
      timing: { ...timing, kind: "lift" },
    };
  return {
    reps: 0,
    setType: "timed",
    timing:
      e.kind === "carry"
        ? {
            ...timing,
            kind: "carry",
            poundsPerHand: e.poundsPerHand,
            distanceMeters: e.distanceMeters,
          }
        : {
            ...timing,
            kind: "cardio",
            distanceMeters: e.distanceMeters,
            speedMph: e.speedMph,
            gradePercent: e.gradePercent,
          },
  };
}

// Record actual rest at the next start, even if the countdown expired or
// another exercise is next. Never infer rest for the final set.
export function recordRest(
  exercises: WorkoutExerciseInput[],
  clock: WorkoutClock,
  start: number,
) {
  const p = clock.phase.type === "active" ? clock.phase.previous : clock.phase;
  if (p?.type !== "rest") return exercises;
  const i = p.exerciseIndex;
  if (exercises[i]?.name !== p.name) return exercises;
  const entry = exercises[i]?.sets[p.index];
  if (!entry?.timing || entry.timing.restSeconds != null) return exercises;
  const timing = {
    ...entry.timing,
    restSeconds: Math.max(0, Math.round(start - p.end)),
  };
  return exercises.map((x, j) =>
    j !== i
      ? x
      : {
          ...x,
          sets: x.sets.map((s, k) => (k === p.index ? { ...s, timing } : s)),
        },
  );
}
