import { compose, maxValue, minValue } from "@/lib/validation";

type WorkoutSetLike = {
  weight?: number | null;
  reps?: number | null;
  setType?: string | null;
};

export const validateSetReps = (value: unknown) =>
  compose(minValue(1), maxValue(1000))(value, "Reps");

export const shouldDiscardSetOnDismiss = (set?: WorkoutSetLike): boolean =>
  validateSetReps(set?.reps) !== undefined;

export const shouldDiscardNewExerciseAfterSetRemoval = (
  isNewExercise: boolean | undefined,
  setCount: number,
): boolean => Boolean(isNewExercise) && setCount <= 1;
