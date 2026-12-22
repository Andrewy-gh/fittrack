import type { ApplicationUser } from "@/lib/application-user";
import { normalizeQueryOptions } from "@/lib/query-option-adapter";
import {
  contributionDataQueryOptions,
  newWorkoutContextQueryOptions,
  workoutQueryOptions,
  workoutsFocusValuesQueryOptions,
  workoutsQueryOptions,
} from "@/features/workouts/api/workouts";
import {
  getDemoContributionDataQueryOptions,
  getDemoNewWorkoutContextQueryOptions,
  getDemoWorkoutsByIdQueryOptions,
  getDemoWorkoutsFocusValuesQueryOptions,
  getDemoWorkoutsQueryOptions,
} from "@/lib/demo-data/query-options";

type WorkoutQueryUser = ApplicationUser | null;

export function getWorkoutListQueryOptions(user: WorkoutQueryUser) {
  return user
    ? normalizeQueryOptions(workoutsQueryOptions(user.id), user.id)
    : normalizeQueryOptions(getDemoWorkoutsQueryOptions());
}

export function getWorkoutByIdQueryOptions(
  user: WorkoutQueryUser,
  workoutId: number,
) {
  return user
    ? normalizeQueryOptions(workoutQueryOptions(workoutId, user.id), user.id)
    : {
        ...normalizeQueryOptions(getDemoWorkoutsByIdQueryOptions(workoutId)),
        // Guest detail reads local storage, so it need not wait for connectivity.
        networkMode: "always" as const,
      };
}

export function getNewWorkoutContextQueryOptions(user: WorkoutQueryUser) {
  return user
    ? normalizeQueryOptions(newWorkoutContextQueryOptions(user.id), user.id)
    : normalizeQueryOptions(getDemoNewWorkoutContextQueryOptions());
}

export function getWorkoutsFocusQueryOptions(user: WorkoutQueryUser) {
  return user
    ? normalizeQueryOptions(workoutsFocusValuesQueryOptions(user.id), user.id)
    : normalizeQueryOptions(getDemoWorkoutsFocusValuesQueryOptions());
}

export function getWorkoutContributionQueryOptions(user: WorkoutQueryUser) {
  return user
    ? normalizeQueryOptions(contributionDataQueryOptions(user.id), user.id)
    : normalizeQueryOptions(getDemoContributionDataQueryOptions());
}
