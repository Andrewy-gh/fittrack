import * as v from "valibot";
import { getDemoGoalIdentity } from "@/lib/demo-data/storage";

type GoalUnit = "lb" | "kg";
export type GoalScope =
  | { kind: "account"; id: string }
  | { kind: "demo"; identity?: string };
type Lookup = { exerciseId?: number | null; exerciseName?: string | null };
type Goal = {
  weight?: { amount: string; unit: GoalUnit };
  reps?: number;
  frequency?: number;
};

const prefix = "fittrack-exercise-goals-v2:";
const accountEpochKey = (id: string) =>
  prefix + JSON.stringify(["account-epoch", id]);
const accountUnitKey = (id: string) => prefix + JSON.stringify(["unit", id]);
const schema = v.strictObject({
  weight: v.optional(
    v.strictObject({ amount: v.string(), unit: v.picklist(["lb", "kg"]) }),
  ),
  reps: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  frequency: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
});

function keyFor(scope: GoalScope, lookup: Lookup): string | null {
  if (!lookup.exerciseId || !Number.isSafeInteger(lookup.exerciseId))
    return null;
  if (scope.kind === "account") {
    if (!scope.id.trim()) return null;
    return prefix + JSON.stringify(["account", scope.id, lookup.exerciseId]);
  }
  const identity = getDemoGoalIdentity(lookup.exerciseId);
  return identity && scope.identity === identity
    ? prefix + JSON.stringify(["demo", identity])
    : null;
}

function validAmount(amount: string, unit: GoalUnit): boolean {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(amount)) return false;
  const value = Number(amount);
  const converted = unit === "lb" ? value * 0.45359237 : value / 0.45359237;
  return (
    Number.isFinite(value) &&
    Number.isFinite(converted) &&
    (converted > 0 || !/[1-9]/.test(amount.split(/e/i)[0] ?? ""))
  );
}

type StoredGoal = { raw: string | null; goal: Goal };

function load(key: string): StoredGoal {
  const raw = localStorage.getItem(key);
  if (raw === null) return { raw, goal: {} };
  const parsed = v.safeParse(schema, JSON.parse(raw));
  if (
    !parsed.success ||
    (parsed.output.weight &&
      !validAmount(parsed.output.weight.amount, parsed.output.weight.unit))
  )
    throw new Error("Invalid goal");
  return { raw, goal: parsed.output };
}

function preferredUnit(scope: GoalScope, weight: Goal["weight"]): GoalUnit {
  const stored =
    scope.kind === "account"
      ? localStorage.getItem(accountUnitKey(scope.id))
      : null;
  return stored === "kg" || stored === "lb" ? stored : (weight?.unit ?? "lb");
}

export function displayWeight(weight: Goal["weight"], unit: GoalUnit): string {
  if (!weight) return "";
  if (weight.unit === unit) return weight.amount;
  const converted =
    weight.unit === "lb"
      ? Number(weight.amount) * 0.45359237
      : Number(weight.amount) / 0.45359237;
  return String(Number(converted.toPrecision(6)));
}

/** Read only the current account's or demo exercise's locally stored goal. */
export function getExerciseGoalSummary(
  scope: GoalScope,
  lookup: Lookup,
): string | null {
  try {
    const key = keyFor(scope, lookup);
    if (!key) return null;
    const { goal } = load(key);
    const unit = preferredUnit(scope, goal.weight);
    return (
      [
        goal.weight && `${displayWeight(goal.weight, unit)} ${unit}`,
        goal.reps != null && `${goal.reps} reps`,
        goal.frequency != null && `${goal.frequency}x / week`,
      ]
        .filter((part) => part !== false && part != null)
        .join(" • ") || null
    );
  } catch {
    return null;
  }
}

/** Open a snapshot for an editor. It must be saved against the same exercise and unit. */
export function beginExerciseGoalEdit(
  scope: GoalScope,
  lookup: Lookup,
  unit?: GoalUnit,
) {
  try {
    const key = keyFor(scope, lookup);
    if (!key) return null;
    const { raw, goal } = load(key);
    const selectedUnit = unit ?? preferredUnit(scope, goal.weight);
    return {
      key,
      raw,
      goal,
      epoch:
        scope.kind === "account"
          ? localStorage.getItem(accountEpochKey(scope.id))
          : null,
      unit: selectedUnit,
      weight: displayWeight(goal.weight, selectedUnit),
      reps: goal.reps == null ? "" : String(goal.reps),
      frequency: goal.frequency == null ? "" : String(goal.frequency),
    };
  } catch {
    return null;
  }
}

type Edit = NonNullable<ReturnType<typeof beginExerciseGoalEdit>>;

/** Validate goal fields independently for accessible error feedback. */
export function validateExerciseGoalFields(
  fields: { weight: string; reps: string; frequency: string },
  unit: GoalUnit,
) {
  const count = (value: string) =>
    value.trim() === "" ||
    (/^\d+$/.test(value.trim()) && Number.isSafeInteger(Number(value)));
  return {
    weight:
      fields.weight.trim() && !validAmount(fields.weight.trim(), unit)
        ? "Enter a non-negative weight."
        : undefined,
    reps: !count(fields.reps)
      ? "Enter a non-negative whole number of reps."
      : undefined,
    frequency: !count(fields.frequency)
      ? "Enter a non-negative whole number for frequency."
      : undefined,
  };
}
/** Save only if the original identity and stored snapshot still match. */
export function saveExerciseGoalEdit(
  scope: GoalScope,
  lookup: Lookup,
  edit: Edit,
  fields: { weight: string; reps: string; frequency: string },
): "ok" | "invalid" | "stale" | "storage-error" {
  const weight = fields.weight.trim();
  if (
    Object.values(validateExerciseGoalFields(fields, edit.unit)).some(Boolean)
  )
    return "invalid";
  try {
    if (
      keyFor(scope, lookup) !== edit.key ||
      (scope.kind === "account" &&
        localStorage.getItem(accountEpochKey(scope.id)) !== edit.epoch) ||
      localStorage.getItem(edit.key) !== edit.raw
    )
      return "stale";
    const goal: Goal = {
      weight:
        weight === edit.weight
          ? edit.goal.weight
          : weight
            ? { amount: weight, unit: edit.unit }
            : undefined,
      reps: fields.reps.trim() ? Number(fields.reps) : undefined,
      frequency: fields.frequency.trim() ? Number(fields.frequency) : undefined,
    };
    const unitKey = scope.kind === "account" ? accountUnitKey(scope.id) : null;
    const previousUnit = unitKey ? localStorage.getItem(unitKey) : null;
    const changeUnit = unitKey !== null && previousUnit !== edit.unit;
    if (changeUnit) localStorage.setItem(unitKey, edit.unit);
    try {
      if (Object.values(goal).some((value) => value !== undefined))
        localStorage.setItem(edit.key, JSON.stringify(goal));
      else localStorage.removeItem(edit.key);
    } catch {
      if (changeUnit) {
        if (previousUnit === null) localStorage.removeItem(unitKey);
        else localStorage.setItem(unitKey, previousUnit);
      }
      return "storage-error";
    }
    return "ok";
  } catch {
    return "storage-error";
  }
}

/** Remove one demo exercise incarnation without touching ownerless legacy data. */
export function clearDemoExerciseGoal(identity: string): void {
  if (typeof window !== "undefined" && identity)
    localStorage.removeItem(prefix + JSON.stringify(["demo", identity]));
}

/** Remove only the departing account's v2 goals; legacy ownerless bytes are untouched. */
export function clearAccountExerciseGoals(userId: string): void {
  if (!userId.trim() || typeof window === "undefined") return;
  // Invalidate even editors opened on absent goals before deleting any records.
  localStorage.setItem(accountEpochKey(userId), crypto.randomUUID());
  localStorage.removeItem(accountUnitKey(userId));
  const start = prefix + `["account",${JSON.stringify(userId)},`;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(start)) keys.push(key);
  }
  keys.forEach((key) => localStorage.removeItem(key));
}
