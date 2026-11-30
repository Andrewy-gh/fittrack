import { valibotValidator } from "@tanstack/valibot-adapter";
import * as v from "valibot";

const optionalIntegerSearchParam = v.optional(
  v.pipe(v.unknown(), v.toNumber(), v.number(), v.integer()),
);

const optionalPositiveIntegerSearchParam = v.optional(
  v.pipe(v.unknown(), v.toNumber(), v.number(), v.integer(), v.minValue(1)),
);

const optionalSortOrderSearchParam = v.optional(v.picklist(["asc", "desc"]));

/** Search validator for workout creation and editing routes. */
export const workoutEditorSearchValidator = valibotValidator(
  v.object({
    addExercise: v.optional(v.boolean()),
    exerciseIndex: optionalIntegerSearchParam,
    newExercise: v.optional(v.boolean()),
  }),
);

/** An explicit Luna token never falls through to the ordinary editor. */
export const newWorkoutSearchValidator = valibotValidator(
  v.object({
    addExercise: v.optional(v.boolean()),
    exerciseIndex: optionalIntegerSearchParam,
    newExercise: v.optional(v.boolean()),
    lunaDraft: v.optional(v.string()),
  }),
);

/** Search validator for the workouts list route. */
export const workoutsSearchValidator = valibotValidator(
  v.object({
    focusArea: v.optional(v.string()),
    sortOrder: optionalSortOrderSearchParam,
    itemsPerPage: optionalPositiveIntegerSearchParam,
    page: optionalPositiveIntegerSearchParam,
  }),
);

/** Search validator for the exercise detail route. */
export const exerciseDetailSearchValidator = valibotValidator(
  v.object({
    sortOrder: optionalSortOrderSearchParam,
    itemsPerPage: optionalPositiveIntegerSearchParam,
    page: optionalPositiveIntegerSearchParam,
  }),
);

/** Search validator for the analytics route. */
export const analyticsSearchValidator = valibotValidator(
  v.object({
    exerciseId: optionalPositiveIntegerSearchParam,
    assessmentWeek: v.optional(
      v.pipe(
        v.string(),
        v.regex(/^\d{4}-\d{2}-\d{2}$/),
        v.check((value) => {
          const date = new Date(value);
          return (
            !Number.isNaN(date.getTime()) &&
            date.toISOString().slice(0, 10) === value
          );
        }, "Invalid assessment week"),
      ),
    ),
  }),
);
