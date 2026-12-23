/** Server workout text and exercise-name limit, measured in Unicode code points. */
export const WORKOUT_TEXT_LIMIT = 256;

/** Count code points like the Go validator, rather than UTF-16 code units. */
export function workoutTextLength(value: string): number {
  return Array.from(value).length;
}

/** Validate the submitted text without truncating the user's draft. */
export function validateWorkoutText(
  value: string,
  label: string,
): string | undefined {
  return workoutTextLength(value) > WORKOUT_TEXT_LIMIT
    ? `${label} must be ${WORKOUT_TEXT_LIMIT} characters or less.`
    : undefined;
}

/** Keep the form and both submission paths aligned with the workout API. */
export function workoutSaveError(
  value: {
    notes?: string | null;
    workoutFocus?: string | null;
    exercises: readonly { name: string; sets: readonly unknown[] }[];
  },
  { trim = true }: { trim?: boolean } = {},
): string | undefined {
  if (!value.exercises.length)
    return "Add an exercise and a set to save this workout.";
  const empty = value.exercises.find((exercise) => !exercise.sets.length);
  if (empty) return `Add a set to ${empty.name} or remove it before saving.`;
  const notes = value.notes ?? "";
  const workoutFocus = value.workoutFocus ?? "";
  return (
    validateWorkoutText(trim ? notes.trim() : notes, "Notes") ??
    validateWorkoutText(
      trim ? workoutFocus.trim() : workoutFocus,
      "Workout focus",
    ) ??
    value.exercises
      .map((exercise) => validateWorkoutText(exercise.name, "Exercise name"))
      .find(Boolean)
  );
}
