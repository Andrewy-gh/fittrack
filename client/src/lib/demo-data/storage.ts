import type {
  StoredExercise,
  StoredSet,
  StoredWorkout,
  WorkoutWorkoutResponse,
  WorkoutWorkoutDetailResponse,
  ExerciseExerciseResponse,
  ExerciseExerciseDetailExerciseResponse,
  ExerciseExerciseDetailResponse,
  ExerciseExerciseWithSetsResponse,
  ExerciseRecentSetsResponse,
} from "./types";
import { STORAGE_KEYS, DEMO_USER_ID } from "./types";
import { WorkoutDateIntentSchema } from "@/features/workouts/utils/workout-day";
import * as v from "valibot";
import {
  INITIAL_EXERCISES,
  INITIAL_SETS,
  INITIAL_WORKOUTS,
  getNextId,
} from "./initial-data";
import {
  bootstrapDemoHistorical1Rm,
  clearDemoHistorical1Rm,
  getDemoExerciseHistorical1Rm,
  handleDemoExerciseDeleted,
  handleDemoWorkoutCreated,
  handleDemoWorkoutDeleted,
  handleDemoWorkoutUpdated,
} from "./historical-1rm";
import type { DemoContributionWorkout } from "@/lib/demo-data/contribution-data";
import { clearDemoExerciseGoal } from "@/features/exercises/utils/exercise-goals";

// ===========================
// localStorage Utilities
// ===========================

type StorageParser<T> = (input: unknown) => T | null;

const StoredExerciseSchema = v.object({
  goal_id: v.optional(v.string()),
  id: v.number(),
  name: v.string(),
  user_id: v.string(),
  created_at: v.string(),
  updated_at: v.string(),
});

const StoredWorkoutSchema = v.object({
  id: v.number(),
  date: v.string(),
  dateIntent: v.nullish(WorkoutDateIntentSchema),
  notes: v.optional(v.string()),
  workout_focus: v.optional(v.string()),
  user_id: v.string(),
  created_at: v.string(),
  updated_at: v.string(),
});

const StoredSetSchema = v.object({
  id: v.number(),
  exercise_id: v.number(),
  workout_id: v.number(),
  weight: v.optional(v.number()),
  reps: v.number(),
  set_type: v.picklist(["warmup", "working"]),
  exercise_order: v.number(),
  set_order: v.number(),
  user_id: v.string(),
  created_at: v.string(),
});

function parseWithSchema<
  TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>,
>(schema: TSchema, input: unknown): v.InferOutput<TSchema> | null {
  const result = v.safeParse(schema, input);
  return result.success ? result.output : null;
}

function parseStoredExercise(input: unknown): StoredExercise | null {
  return parseWithSchema(StoredExerciseSchema, input);
}

function parseStoredWorkout(input: unknown): StoredWorkout | null {
  return parseWithSchema(StoredWorkoutSchema, input);
}

function parseStoredSet(input: unknown): StoredSet | null {
  return parseWithSchema(StoredSetSchema, input);
}

function parseArray<T>(
  input: unknown,
  parseItem: StorageParser<T>,
): T[] | null {
  if (!Array.isArray(input)) {
    return null;
  }

  const items: T[] = [];
  for (const itemInput of input) {
    const item = parseItem(itemInput);
    if (item === null) {
      return null;
    }
    items.push(item);
  }

  return items;
}

function parseStoredExercises(input: unknown): StoredExercise[] | null {
  return parseArray(input, parseStoredExercise);
}

function parseStoredWorkouts(input: unknown): StoredWorkout[] | null {
  return parseArray(input, parseStoredWorkout);
}

function parseStoredSets(input: unknown): StoredSet[] | null {
  return parseArray(input, parseStoredSet);
}

function getFromStorage<T>(
  key: string,
  defaultValue: T,
  parseStoredValue: StorageParser<T>,
): T {
  if (typeof window === "undefined") return defaultValue;

  const stored = localStorage.getItem(key);
  if (!stored) return defaultValue;

  try {
    const parsed: unknown = JSON.parse(stored);
    return parseStoredValue(parsed) ?? defaultValue;
  } catch {
    return defaultValue;
  }
}

function getStoredExercises(): StoredExercise[] {
  return getFromStorage(STORAGE_KEYS.EXERCISES, [], parseStoredExercises);
}

function getStoredWorkouts(): StoredWorkout[] {
  return getFromStorage(STORAGE_KEYS.WORKOUTS, [], parseStoredWorkouts);
}

function getStoredSets(): StoredSet[] {
  return getFromStorage(STORAGE_KEYS.SETS, [], parseStoredSets);
}

function setInStorage<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(key, JSON.stringify(value));
}

// ===========================
// Initialization
// ===========================

export function initializeDemoData(): void {
  if (typeof window === "undefined") return;
  try {
    initializeDemoStorage();
  } catch {
    throw new Error(
      "Demo data is unavailable. Allow site storage or free device space, then try again.",
    );
  }
}

function initializeDemoStorage(): void {
  const hasData = localStorage.getItem(STORAGE_KEYS.WORKOUTS);

  if (!hasData) {
    setInStorage(
      STORAGE_KEYS.EXERCISES,
      INITIAL_EXERCISES.map((exercise) => ({
        ...exercise,
        goal_id: crypto.randomUUID(),
      })),
    );
    setInStorage(STORAGE_KEYS.WORKOUTS, INITIAL_WORKOUTS);
    setInStorage(STORAGE_KEYS.SETS, INITIAL_SETS);
    bootstrapDemoHistorical1Rm();
  } else {
    const exercises = getStoredExercises();
    if (exercises.some((exercise) => !exercise.goal_id)) {
      setInStorage(
        STORAGE_KEYS.EXERCISES,
        exercises.map((exercise) => ({
          ...exercise,
          goal_id: exercise.goal_id || crypto.randomUUID(),
        })),
      );
    }
  }
}

/** Stable for one demo exercise incarnation, including across renames. */
export function getDemoGoalIdentity(id: number): string | null {
  return (
    getStoredExercises().find((exercise) => exercise.id === id)?.goal_id || null
  );
}

export function clearDemoData(): void {
  if (typeof window === "undefined") return;
  for (const exercise of getStoredExercises()) {
    if (exercise.goal_id) clearDemoExerciseGoal(exercise.goal_id);
  }
  localStorage.removeItem(STORAGE_KEYS.EXERCISES);
  localStorage.removeItem(STORAGE_KEYS.WORKOUTS);
  localStorage.removeItem(STORAGE_KEYS.SETS);
  clearDemoHistorical1Rm();
}

// ===========================
// Exercise CRUD
// ===========================

export function getAllExercises(): (ExerciseExerciseResponse & {
  goal_id?: string;
})[] {
  const exercises = getStoredExercises();
  return exercises.map((ex) => ({
    id: ex.id,
    goal_id: ex.goal_id,
    name: ex.name,
    user_id: ex.user_id,
    created_at: ex.created_at,
    updated_at: ex.updated_at,
    catalog_id: null,
    historical_1rm: null,
    historical_1rm_source_workout_id: null,
    historical_1rm_updated_at: null,
  }));
}

export function updateExercise(id: number, name: string): boolean {
  const exercises = getStoredExercises();
  const exercise = exercises.find((ex) => ex.id === id);
  if (!exercise) return false;

  // Match the API's exact (user_id, name) constraint; the PATCH does not trim.
  if (
    exercises.some(
      (ex) =>
        ex.id !== id && ex.user_id === exercise.user_id && ex.name === name,
    )
  ) {
    throw new Error(`Exercise name "${name}" already exists`);
  }

  exercise.name = name;
  exercise.updated_at = new Date().toISOString();

  setInStorage(STORAGE_KEYS.EXERCISES, exercises);
  return true;
}

export function deleteExercise(id: number): boolean {
  const exercises = getStoredExercises();
  const filtered = exercises.filter((ex) => ex.id !== id);

  if (filtered.length === exercises.length) return false;

  const goalId = exercises.find((exercise) => exercise.id === id)?.goal_id;
  if (goalId) clearDemoExerciseGoal(goalId);

  // Also delete all sets referencing this exercise
  const sets = getStoredSets();
  const filteredSets = sets.filter((set) => set.exercise_id !== id);
  setInStorage(STORAGE_KEYS.SETS, filteredSets);
  handleDemoExerciseDeleted(id);

  setInStorage(STORAGE_KEYS.EXERCISES, filtered);
  return true;
}

// Keep the zero-based demo storage format, including existing saved workouts.
// The API exposes one-based positions.
function toApiSetOrder(set: StoredSet) {
  return {
    exercise_order: set.exercise_order + 1,
    set_order: set.set_order + 1,
  };
}

// Get all sets for a specific exercise (with workout context)
export function getExerciseWithSets(
  exerciseId: number,
): ExerciseExerciseWithSetsResponse[] {
  const sets = getStoredSets();
  const workouts = getStoredWorkouts();
  const exercises = getStoredExercises();

  const exerciseSets = sets.filter((set) => set.exercise_id === exerciseId);

  return exerciseSets.map((set) => {
    const workout = workouts.find((w) => w.id === set.workout_id);
    const exercise = exercises.find((e) => e.id === set.exercise_id);

    return {
      set_id: set.id,
      exercise_id: set.exercise_id,
      exercise_name: exercise?.name || "Unknown",
      workout_id: set.workout_id,
      workout_date: workout?.date || "",
      dateIntent: workout?.dateIntent ?? undefined,
      workout_notes: workout?.notes,
      reps: set.reps,
      weight: set.weight,
      set_type: set.set_type,
      ...toApiSetOrder(set),
      volume: (set.weight || 0) * set.reps,
    };
  });
}

function computeBestE1rmFromWorkingSets(
  sets: ExerciseExerciseWithSetsResponse[],
): number | undefined {
  let best: number | undefined;
  for (const set of sets) {
    if (set.set_type !== "working") continue;
    const weight = set.weight ?? 0;
    const e1rm = weight * (1 + set.reps / 30);
    if (!Number.isFinite(e1rm)) continue;
    if (best == null || e1rm > best) {
      best = e1rm;
    }
  }
  return best;
}

export function getExerciseDetail(
  exerciseId: number,
): ExerciseExerciseDetailResponse & { exercise: { goal_id?: string } } {
  const exercises = getStoredExercises();
  const exercise = exercises.find((e) => e.id === exerciseId);
  if (!exercise) throw new Error("Exercise not found");

  const hist = getDemoExerciseHistorical1Rm(exerciseId);
  const sets = getExerciseWithSets(exerciseId);
  const bestE1rm = computeBestE1rmFromWorkingSets(sets);

  const exerciseResp: ExerciseExerciseDetailExerciseResponse & {
    goal_id?: string;
  } = {
    id: exercise.id,
    goal_id: exercise.goal_id,
    name: exercise.name,
    created_at: exercise.created_at,
    updated_at: exercise.updated_at,
    user_id: exercise.user_id,
    historical_1rm: hist?.historical_1rm,
    historical_1rm_updated_at: hist?.updated_at,
    historical_1rm_source_workout_id: hist?.source_workout_id ?? undefined,
    best_e1rm: bestE1rm,
  };

  return {
    exercise: exerciseResp,
    sets,
  };
}

/** Returns the latest three sets by workout date, then set position, like the API. */
export function getExerciseRecentSets(
  exerciseId: number,
): ExerciseRecentSetsResponse[] {
  const workouts = new Map(
    getStoredWorkouts().map((workout) => [workout.id, workout]),
  );

  return getStoredSets()
    .filter((set) => set.exercise_id === exerciseId)
    .flatMap((set) => {
      const workout = workouts.get(set.workout_id);
      return workout ? [{ set, workout }] : [];
    })
    .sort(
      (a, b) =>
        new Date(b.workout.date).getTime() -
          new Date(a.workout.date).getTime() ||
        b.set.set_order - a.set.set_order,
    )
    .slice(0, 3)
    .map(({ set, workout }) => ({
      set_id: set.id,
      workout_id: workout.id,
      workout_date: workout.date,
      dateIntent: workout.dateIntent ?? undefined,
      workout_focus: workout.workout_focus ?? null,
      reps: set.reps,
      weight: set.weight ?? null,
      ...toApiSetOrder(set),
      created_at: set.created_at,
    }));
}

// ===========================
// Workout CRUD
// ===========================

export function getAllWorkouts(): WorkoutWorkoutResponse[] {
  const workouts = getStoredWorkouts();

  return workouts
    .sort(
      (a, b) =>
        new Date(b.date).getTime() - new Date(a.date).getTime() || b.id - a.id,
    )
    .map((workout) => ({
      id: workout.id,
      date: workout.date,
      dateIntent: workout.dateIntent,
      notes: workout.notes,
      workout_focus: workout.workout_focus,
      user_id: workout.user_id,
      created_at: workout.created_at,
      updated_at: workout.updated_at,
    }));
}

export function getAllWorkoutsForContribution(): DemoContributionWorkout[] {
  const workouts = getStoredWorkouts();
  const sets = getStoredSets();

  return workouts.map((workout) => {
    const workingSets = sets.filter(
      (set) => set.workout_id === workout.id && set.set_type === "working",
    );

    return {
      id: workout.id,
      date: workout.date,
      dateIntent: workout.dateIntent,
      workout_focus: workout.workout_focus,
      volume: workingSets.reduce(
        (sum, set) => sum + (set.weight || 0) * set.reps,
        0,
      ),
      workingSetCount: workingSets.length,
    };
  });
}

export function getWorkoutById(id: number): WorkoutWorkoutDetailResponse {
  const sets = getStoredSets();
  const workouts = getStoredWorkouts();
  const exercises = getStoredExercises();

  const workout = workouts.find((w) => w.id === id);
  if (!workout) throw new Error("Workout not found");

  const workoutSets = sets
    .filter((set) => set.workout_id === id)
    .sort((a, b) => {
      if (a.exercise_order !== b.exercise_order) {
        return (a.exercise_order || 0) - (b.exercise_order || 0);
      }
      return (a.set_order || 0) - (b.set_order || 0);
    });

  return {
    summary:
      workoutSets.length === 0
        ? {
            id: workout.id,
            date: workout.date,
            notes: workout.notes,
            workout_focus: workout.workout_focus,
          }
        : undefined,
    dateIntent: workout.dateIntent,
    recommendations: [],
    sets: workoutSets.map((set) => {
      const exercise = exercises.find((e) => e.id === set.exercise_id);

      return {
        workout_id: workout.id,
        workout_date: workout.date,
        workout_notes: workout.notes,
        workout_focus: workout.workout_focus,
        set_id: set.id,
        exercise_id: set.exercise_id,
        exercise_name: exercise?.name || "Unknown",
        ...toApiSetOrder(set),
        reps: set.reps,
        weight: set.weight,
        set_type: set.set_type,
        volume: (set.weight || 0) * set.reps,
      };
    }),
  };
}

interface CreateWorkoutInput {
  date: string;
  dateIntent?: StoredWorkout["dateIntent"];
  notes?: string | null;
  workoutFocus?: string | null;
  exercises: Array<{
    name: string;
    sets: Array<{
      reps: number;
      weight?: number | null;
      setType: "warmup" | "working";
    }>;
  }>;
}

type DemoMutationResult = {
  success: boolean;
};

export function createWorkout(input: CreateWorkoutInput): DemoMutationResult {
  const workouts = getStoredWorkouts();
  const sets = getStoredSets();
  const exercises = getStoredExercises();

  // Create new workout
  const newWorkout: StoredWorkout = {
    id: getNextId(workouts),
    date: input.date,
    dateIntent: input.dateIntent,
    notes: input.notes ?? undefined,
    workout_focus: input.workoutFocus ?? undefined,
    user_id: DEMO_USER_ID,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  workouts.push(newWorkout);
  setInStorage(STORAGE_KEYS.WORKOUTS, workouts);

  // Create sets for each exercise
  input.exercises.forEach((exerciseInput, exerciseIndex) => {
    // Find or create exercise
    let exercise = exercises.find((e) => e.name === exerciseInput.name);

    if (!exercise) {
      exercise = {
        id: getNextId(exercises),
        goal_id: crypto.randomUUID(),
        name: exerciseInput.name,
        user_id: DEMO_USER_ID,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      exercises.push(exercise);
    }

    // Create sets for this exercise
    exerciseInput.sets.forEach((setInput, setIndex) => {
      const newSet: StoredSet = {
        id: getNextId(sets),
        exercise_id: exercise.id,
        workout_id: newWorkout.id,
        reps: setInput.reps,
        weight: setInput.weight ?? undefined,
        set_type: setInput.setType,
        exercise_order: exerciseIndex,
        set_order: setIndex,
        user_id: DEMO_USER_ID,
        created_at: new Date().toISOString(),
      };
      sets.push(newSet);
    });
  });

  setInStorage(STORAGE_KEYS.EXERCISES, exercises);
  setInStorage(STORAGE_KEYS.SETS, sets);
  handleDemoWorkoutCreated(newWorkout.id);

  return { success: true };
}

export function updateWorkout(
  id: number,
  input: CreateWorkoutInput,
): DemoMutationResult {
  const workouts = getStoredWorkouts();
  const sets = getStoredSets();
  const exercises = getStoredExercises();

  const workoutIndex = workouts.findIndex((w) => w.id === id);
  if (workoutIndex === -1) return { success: false };

  // Update workout metadata
  workouts[workoutIndex] = {
    ...workouts[workoutIndex],
    date: input.date,
    dateIntent:
      input.dateIntent !== undefined
        ? input.dateIntent
        : new Date(input.date).getTime() ===
            new Date(workouts[workoutIndex].date).getTime()
          ? workouts[workoutIndex].dateIntent
          : undefined,
    notes: input.notes ?? undefined,
    workout_focus: input.workoutFocus ?? undefined,
    updated_at: new Date().toISOString(),
  };

  // Delete old sets for this workout
  const filteredSets = sets.filter((set) => set.workout_id !== id);

  // Create new sets
  const newSets: StoredSet[] = [];
  input.exercises.forEach((exerciseInput, exerciseIndex) => {
    let exercise = exercises.find((e) => e.name === exerciseInput.name);

    if (!exercise) {
      exercise = {
        id: getNextId([
          ...exercises,
          ...newSets.map((s) => ({ id: s.exercise_id })),
        ]),
        name: exerciseInput.name,
        goal_id: crypto.randomUUID(),
        user_id: DEMO_USER_ID,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      exercises.push(exercise);
    }

    exerciseInput.sets.forEach((setInput, setIndex) => {
      const newSet: StoredSet = {
        id: getNextId([...filteredSets, ...newSets]),
        exercise_id: exercise.id,
        workout_id: id,
        reps: setInput.reps,
        weight: setInput.weight ?? undefined,
        set_type: setInput.setType,
        exercise_order: exerciseIndex,
        set_order: setIndex,
        user_id: DEMO_USER_ID,
        created_at: new Date().toISOString(),
      };
      newSets.push(newSet);
    });
  });

  setInStorage(STORAGE_KEYS.WORKOUTS, workouts);
  setInStorage(STORAGE_KEYS.EXERCISES, exercises);
  setInStorage(STORAGE_KEYS.SETS, [...filteredSets, ...newSets]);
  handleDemoWorkoutUpdated(id);

  return { success: true };
}

export function deleteWorkout(id: number): boolean {
  const workouts = getStoredWorkouts();
  const sets = getStoredSets();

  const filtered = workouts.filter((w) => w.id !== id);
  if (filtered.length === workouts.length) return false;

  // Delete all sets for this workout
  const filteredSets = sets.filter((set) => set.workout_id !== id);

  setInStorage(STORAGE_KEYS.WORKOUTS, filtered);
  setInStorage(STORAGE_KEYS.SETS, filteredSets);
  handleDemoWorkoutDeleted(id);

  return true;
}

// ===========================
// Focus Values
// ===========================

export function getWorkoutFocusValues(): string[] {
  const workouts = getStoredWorkouts();
  const focusValues = workouts
    .map((w) => w.workout_focus)
    .filter((focus): focus is string => !!focus);

  return Array.from(new Set(focusValues)).sort();
}
