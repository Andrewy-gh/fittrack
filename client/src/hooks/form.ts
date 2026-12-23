import { lazy } from "react";
import { createFormHook, createFormHookContexts } from "@tanstack/react-form";

export const { fieldContext, useFieldContext, formContext, useFormContext } =
  createFormHookContexts();

const DatePicker = lazy(() => import("../components/form/date-picker"));
const NotesTextarea = lazy(() => import("../components/form/notes-textarea"));
const AddExerciseField = lazy(
  () => import("../features/workouts/components/form/add-exercise-field"),
);
const WorkoutFocusCombobox = lazy(
  () => import("../features/workouts/components/form/workout-focus-combobox"),
);

export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {
    DatePicker,
    NotesTextarea,
    AddExerciseField,
    WorkoutFocusCombobox,
  },
  formComponents: {},
});

export type UseAppForm = ReturnType<typeof useAppForm>;
