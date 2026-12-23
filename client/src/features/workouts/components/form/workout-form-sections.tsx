import { formatTime } from "../../utils/timing";
import { workoutSaveError } from "@/lib/workout-text";
import {
  type CSSProperties,
  type LazyExoticComponent,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import { Link, useRouter } from "@tanstack/react-router";
import type { AppFieldExtendedReactFormApi } from "@tanstack/react-form";
import type {
  FormAsyncValidateOrFn,
  FormValidateOrFn,
  Updater,
} from "@tanstack/form-core";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  type DragEndEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { PencilLine, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type {
  WorkoutCreateWorkoutHttpBody,
  WorkoutDateIntent,
  WorkoutExerciseInput,
  WorkoutUpdateWorkoutRequest,
} from "@/client";
import type { WorkoutFocus } from "@/features/workouts/api/workouts";
import type { DbExercise } from "@/features/exercises/api/exercises";
import { cn } from "@/lib/utils";
import type { ReorderableExercise } from "./use-exercise-reorder";

export type WorkoutExerciseCard = Pick<WorkoutExerciseInput, "name" | "sets">;
type SortableHandleAttributes = ReturnType<typeof useSortable>["attributes"];
type SortableHandleListeners = ReturnType<typeof useSortable>["listeners"];
type SortableHandleRef = ReturnType<typeof useSortable>["setActivatorNodeRef"];
type WorkoutCardStyle = CSSProperties & {
  "--wiggle-index": number;
};

type WorkoutFormValues =
  | WorkoutCreateWorkoutHttpBody
  | WorkoutUpdateWorkoutRequest;
type WorkoutFormSyncValidator<TFormValues> =
  | FormValidateOrFn<TFormValues>
  | undefined;
type WorkoutFormAsyncValidator<TFormValues> =
  | FormAsyncValidateOrFn<TFormValues>
  | undefined;
type LazyFieldComponent<TProps extends object = Record<string, never>> =
  LazyExoticComponent<(props: TProps) => ReactElement>;
type LazyEmptyFieldComponent = LazyExoticComponent<() => ReactElement>;
type WorkoutFormFieldComponents = {
  DatePicker: LazyFieldComponent<{
    originalDate?: string;
    originalDateIntent?: WorkoutDateIntent | null;
  }>;
  NotesTextarea: LazyEmptyFieldComponent;
  AddExerciseField: LazyFieldComponent<{
    exercises: DbExercise[];
    onAddExercise: (exerciseIndex: number, exerciseId?: number) => void;
  }>;
  WorkoutFocusCombobox: LazyFieldComponent<{
    canRenameFocus: boolean;
    workoutsFocus: WorkoutFocus[];
  }>;
};
type WorkoutFormApi<TFormValues extends WorkoutFormValues> =
  AppFieldExtendedReactFormApi<
    TFormValues,
    WorkoutFormSyncValidator<TFormValues>,
    WorkoutFormSyncValidator<TFormValues>,
    WorkoutFormAsyncValidator<TFormValues>,
    WorkoutFormSyncValidator<TFormValues>,
    WorkoutFormAsyncValidator<TFormValues>,
    WorkoutFormSyncValidator<TFormValues>,
    WorkoutFormAsyncValidator<TFormValues>,
    WorkoutFormSyncValidator<TFormValues>,
    WorkoutFormAsyncValidator<TFormValues>,
    WorkoutFormAsyncValidator<TFormValues>,
    unknown,
    WorkoutFormFieldComponents,
    Record<string, never>
  >;

export type WorkoutFormSectionApi<
  TFormValues extends WorkoutFormValues = WorkoutFormValues,
> = Pick<WorkoutFormApi<TFormValues>, "AppField" | "Subscribe">;
export type WorkoutExerciseArrayField = {
  readonly state: {
    readonly value: WorkoutExerciseCard[];
  };
  readonly removeValue: (index: number) => void;
  readonly handleChange: (updater: Updater<WorkoutExerciseCard[]>) => void;
};

type WorkoutMetadataFieldsProps<
  TFormValues extends WorkoutFormValues = WorkoutFormValues,
> = {
  form: WorkoutFormSectionApi<TFormValues>;
  workoutsFocus: WorkoutFocus[];
  canRenameFocus: boolean;
  originalDate?: string;
  originalDateIntent?: WorkoutDateIntent | null;
};

type WorkoutExerciseCardsProps = {
  exercises: ReorderableExercise<WorkoutExerciseCard>[];
  dataTestId: string;
  canEditOrder: boolean;
  hasPendingOrderChanges: boolean;
  isReorderMode: boolean;
  onCancelOrder: () => void;
  onEditOrder: () => void;
  onRemoveExercise?: (index: number) => void;
  onReorderExercises: (activeId: string, overId: string) => void;
  onSaveOrder: () => void;
  formatVolume: (volume: number) => string;
  renderNameSupplement?: (exercise: WorkoutExerciseCard) => ReactNode;
};

type WorkoutFormActionsProps<
  TFormValues extends WorkoutFormValues = WorkoutFormValues,
> = {
  form: WorkoutFormSectionApi<TFormValues>;
  activeSet?: boolean;
  isReorderMode: boolean;
};

function getExerciseVolume(exercise: WorkoutExerciseCard): number {
  return exercise.sets.reduce(
    (total, set) => total + (set.reps || 0) * (set.weight || 0),
    0,
  );
}

export function WorkoutMetadataFields<
  TFormValues extends WorkoutFormValues = WorkoutFormValues,
>({
  form,
  workoutsFocus,
  canRenameFocus,
  originalDate,
  originalDateIntent,
}: WorkoutMetadataFieldsProps<TFormValues>) {
  return (
    <div className="grid grid-cols-2 gap-4 mb-4">
      <form.AppField
        name="date"
        children={(field) => (
          <field.DatePicker
            originalDate={originalDate}
            originalDateIntent={originalDateIntent}
          />
        )}
      />
      <form.AppField
        name="workoutFocus"
        children={(field) => (
          <field.WorkoutFocusCombobox
            workoutsFocus={workoutsFocus}
            canRenameFocus={canRenameFocus}
          />
        )}
      />
      <div className="col-span-2">
        <form.AppField
          name="notes"
          children={(field) => <field.NotesTextarea />}
        />
      </div>
    </div>
  );
}

/**
 * The workout form remounts when you come back from an exercise or the
 * exercise picker, so keyboard focus would fall to the page. Send it to the
 * card you left, or to "Add Exercise" when that card no longer exists.
 */
export function useFormScreenReturnFocus(screen: number | "add" | null) {
  const previous = useRef(screen);
  useLayoutEffect(() => {
    const left = previous.current;
    previous.current = screen;
    if (screen !== null || left === null) return;
    const card =
      typeof left === "number"
        ? document.querySelectorAll<HTMLElement>("[data-exercise-primary]")[
            left
          ]
        : undefined;
    (
      card ?? document.querySelector<HTMLElement>("[data-add-exercise]")
    )?.focus();
  }, [screen]);
}

export function WorkoutExerciseCards({
  exercises,
  dataTestId,
  canEditOrder,
  hasPendingOrderChanges,
  isReorderMode,
  onCancelOrder,
  onEditOrder,
  onRemoveExercise,
  onReorderExercises,
  onSaveOrder,
  formatVolume,
  renderNameSupplement,
}: WorkoutExerciseCardsProps) {
  const router = useRouter();
  const exerciseListRef = useRef<HTMLDivElement>(null);
  const editOrderRef = useRef<HTMLButtonElement>(null);
  const previousReorderMode = useRef(isReorderMode);

  useLayoutEffect(() => {
    if (previousReorderMode.current === isReorderMode) return;
    previousReorderMode.current = isReorderMode;
    if (isReorderMode) {
      exerciseListRef.current
        ?.querySelector<HTMLButtonElement>("[data-reorder-handle]")
        ?.focus();
    } else {
      editOrderRef.current?.focus();
    }
  }, [isReorderMode]);

  const removeExercise = (index: number) => {
    const list = exerciseListRef.current;
    const controls = list?.querySelectorAll<HTMLButtonElement>(
      "[data-exercise-primary]",
    );
    const nextControl =
      controls?.[index + 1] ??
      controls?.[index - 1] ??
      list?.closest("form")?.querySelector<HTMLElement>("[data-add-exercise]");
    nextControl?.focus();
    onRemoveExercise?.(index);
  };
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 4 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 120, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id) {
      return;
    }

    onReorderExercises(String(active.id), String(over.id));
  };

  const exerciseList = (
    <div
      className="space-y-3"
      ref={exerciseListRef}
    >
      {exercises.map(({ exercise, id }, exerciseIndex) => {
        if (isReorderMode) {
          return (
            <SortableWorkoutExerciseCard
              key={id}
              dataTestId={dataTestId}
              exercise={exercise}
              exerciseIndex={exerciseIndex}
              formatVolume={formatVolume}
              id={id}
              renderNameSupplement={renderNameSupplement}
            />
          );
        }

        return (
          <WorkoutExerciseCardContent
            key={id}
            dataTestId={dataTestId}
            exercise={exercise}
            exerciseIndex={exerciseIndex}
            formatVolume={formatVolume}
            onOpenExercise={() => {
              void router.navigate({
                to: ".",
                search: (prev) => ({ ...prev, exerciseIndex }),
                state: { fromWorkoutOverview: true },
              });
            }}
            onRemoveExercise={onRemoveExercise ? removeExercise : undefined}
            renderNameSupplement={renderNameSupplement}
          />
        );
      })}
    </div>
  );

  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-card-foreground">
            Exercises
          </p>
          <p className="text-sm text-muted-foreground">
            {isReorderMode
              ? "Drag the handle to lock in the exercise order, then save it."
              : "Tap an exercise card to manage its sets and details."}
          </p>
        </div>
        {isReorderMode ? (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCancelOrder}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={onSaveOrder}
              disabled={!hasPendingOrderChanges}
              data-testid="save-exercise-order"
            >
              Save
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            ref={editOrderRef}
            onClick={onEditOrder}
            disabled={!canEditOrder}
            data-testid="edit-exercise-order"
          >
            <PencilLine className="mr-1.5 h-4 w-4" />
            Edit order
          </Button>
        )}
      </div>

      {isReorderMode ? (
        <DndContext
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={handleDragEnd}
          sensors={sensors}
        >
          <SortableContext
            items={exercises.map(({ id }) => id)}
            strategy={verticalListSortingStrategy}
          >
            {exerciseList}
          </SortableContext>
        </DndContext>
      ) : (
        exerciseList
      )}
    </section>
  );
}

function WorkoutExerciseCardContent({
  dataTestId,
  exercise,
  exerciseIndex,
  formatVolume,
  isDragging = false,
  isReorderMode = false,
  onOpenExercise,
  onRemoveExercise,
  renderNameSupplement,
  sortableAttributes,
  sortableListeners,
  sortableHandleRef,
}: {
  dataTestId: string;
  exercise: WorkoutExerciseCard;
  exerciseIndex: number;
  formatVolume: (volume: number) => string;
  isDragging?: boolean;
  isReorderMode?: boolean;
  onOpenExercise?: () => void;
  onRemoveExercise?: (index: number) => void;
  renderNameSupplement?: (exercise: WorkoutExerciseCard) => ReactNode;
  sortableAttributes?: SortableHandleAttributes;
  sortableListeners?: SortableHandleListeners;
  sortableHandleRef?: SortableHandleRef;
}) {
  const volume = getExerciseVolume(exercise);
  const workSeconds = exercise.sets.reduce(
    (total, set) => total + (set.timing?.seconds ?? 0),
    0,
  );
  const amount = workSeconds ? formatTime(workSeconds) : formatVolume(volume);
  const unit = workSeconds ? "work" : "volume";
  const reorderModeStyle: WorkoutCardStyle | undefined = isReorderMode
    ? { "--wiggle-index": exerciseIndex }
    : undefined;

  return (
    <Card
      className={cn(
        "p-4 transition-all duration-200",
        isReorderMode
          ? "border-primary/30 bg-primary/5 workout-card-wiggle"
          : "hover:shadow-md",
        isDragging && "opacity-80 shadow-lg ring-1 ring-primary/30",
      )}
      style={reorderModeStyle}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            {isReorderMode ? (
              <div className="mb-2 flex min-w-0 items-center gap-2">
                <div className="min-w-0">
                  <span className="text-sm font-medium">{exercise.name}</span>
                  {renderNameSupplement?.(exercise)}
                </div>
              </div>
            ) : (
              <button
                type="button"
                aria-label={`Edit ${exercise.name}`}
                data-testid={dataTestId}
                data-exercise-primary
                className="mb-2 flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                onClick={onOpenExercise}
              >
                <div className="min-w-0">
                  <span className="text-sm font-medium">{exercise.name}</span>
                  {renderNameSupplement?.(exercise)}
                </div>
              </button>
            )}
            {isReorderMode ? (
              <button
                type="button"
                ref={sortableHandleRef}
                data-reorder-handle
                className="flex h-10 w-10 shrink-0 cursor-grab items-center justify-center rounded-full border border-border/70 bg-background/90 text-muted-foreground transition hover:border-primary/40 hover:text-primary active:cursor-grabbing"
                aria-label={`Reorder ${exercise.name}`}
                {...sortableAttributes}
                {...sortableListeners}
              >
                <span
                  className="flex flex-col gap-1"
                  aria-hidden="true"
                >
                  <span className="h-0.5 w-4 rounded-full bg-current"></span>
                  <span className="h-0.5 w-4 rounded-full bg-current"></span>
                  <span className="h-0.5 w-4 rounded-full bg-current"></span>
                </span>
              </button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-primary hover:bg-primary/10 hover:text-primary/80"
                disabled={!onRemoveExercise}
                aria-label={`Delete ${exercise.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  event.preventDefault();
                  onRemoveExercise?.(exerciseIndex);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>

          <div className="flex items-end justify-between gap-3">
            {isReorderMode ? (
              <>
                <div>
                  <div className="text-lg font-bold text-card-foreground">
                    {exercise.sets.length}
                  </div>
                  <div className="text-sm font-semibold uppercase tracking-tight text-muted-foreground">
                    sets
                  </div>
                </div>

                <div className="flex items-end gap-4">
                  <div className="text-right">
                    <div className="text-lg font-bold text-card-foreground">
                      {amount}
                    </div>
                    <div className="text-sm font-semibold uppercase tracking-tight text-muted-foreground">
                      {unit}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <button
                type="button"
                aria-label={`${exercise.name}: ${exercise.sets.length} sets, ${amount} ${unit}`}
                className="flex w-full items-end justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                onClick={onOpenExercise}
              >
                <div>
                  <div className="text-lg font-bold text-card-foreground">
                    {exercise.sets.length}
                  </div>
                  <div className="text-sm font-semibold uppercase tracking-tight text-muted-foreground">
                    sets
                  </div>
                </div>

                <div className="flex items-end gap-4">
                  <div className="text-right">
                    <div className="text-lg font-bold text-card-foreground">
                      {amount}
                    </div>
                    <div className="text-sm font-semibold uppercase tracking-tight text-muted-foreground">
                      {unit}
                    </div>
                  </div>
                </div>
              </button>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

function SortableWorkoutExerciseCard({
  dataTestId,
  exercise,
  exerciseIndex,
  formatVolume,
  id,
  renderNameSupplement,
}: {
  dataTestId: string;
  exercise: WorkoutExerciseCard;
  exerciseIndex: number;
  formatVolume: (volume: number) => string;
  id: string;
  renderNameSupplement?: (exercise: WorkoutExerciseCard) => ReactNode;
}) {
  const {
    attributes,
    isDragging,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
    >
      <WorkoutExerciseCardContent
        dataTestId={dataTestId}
        exercise={exercise}
        exerciseIndex={exerciseIndex}
        formatVolume={formatVolume}
        isDragging={isDragging}
        isReorderMode
        renderNameSupplement={renderNameSupplement}
        sortableAttributes={attributes}
        sortableHandleRef={setActivatorNodeRef}
        sortableListeners={listeners}
      />
    </div>
  );
}

export function WorkoutFormActions<
  TFormValues extends WorkoutFormValues = WorkoutFormValues,
>({ form, isReorderMode, activeSet }: WorkoutFormActionsProps<TFormValues>) {
  return (
    <>
      <div className="py-6">
        {isReorderMode ? (
          <Button
            type="button"
            variant="outline"
            size="action"
            className="w-full"
            disabled
          >
            <Plus className="mr-2 h-5 w-5" />
            Save order before adding exercises
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="action"
            className="w-full"
            asChild
          >
            <Link
              to="."
              search={(prev) => ({ ...prev, addExercise: true })}
              data-add-exercise
              state={{ fromWorkoutOverview: true }}
            >
              <Plus className="mr-2 h-5 w-5" />
              Add Exercise
            </Link>
          </Button>
        )}
      </div>
      <div className="mt-8">
        <form.Subscribe
          selector={(state) => state}
          children={(state) => {
            const saveError = workoutSaveError(state.values);
            return (
              <>
                {saveError && (
                  <p
                    role={state.values.exercises.length ? "alert" : "status"}
                    className={
                      state.values.exercises.length
                        ? "text-sm text-destructive mb-2"
                        : "text-sm text-muted-foreground mb-2"
                    }
                  >
                    {saveError}
                  </p>
                )}
                <Button
                  type="submit"
                  disabled={
                    state.isSubmitting ||
                    !state.canSubmit ||
                    activeSet ||
                    isReorderMode ||
                    Boolean(saveError)
                  }
                  size="action"
                  className="w-full"
                >
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                  {state.isSubmitting ? "Saving..." : "Save"}
                </Button>
              </>
            );
          }}
        />
      </div>
    </>
  );
}
