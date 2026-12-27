import { useExerciseCatalog } from "@/features/exercises/api/exercise-catalog";
import { CatalogLinkOffer } from "./catalog-link-offer";
import { ExerciseClassification } from "./exercise-classification";
import { ExerciseMuscles } from "./exercise-muscles";
import { ExerciseDemonstration } from "./exercise-demonstration";
import { featureFlags } from "@/lib/feature-flags";
import { type MouseEvent, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Toggle } from "@/components/ui/toggle";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PaginationControl } from "@/components/ui/pagination-control";
import { sortByExerciseAndSetOrder } from "@/lib/utils";
import type {
  ExerciseExerciseDetailExerciseResponse,
  ExerciseExerciseWithSetsResponse,
} from "@/client";
import { ExerciseDeleteDialog } from "@/features/exercises/components/exercise-delete-dialog";
import { ExerciseEditDialog } from "@/features/exercises/components/exercise-edit-dialog";
import { ExerciseDetailHeader } from "@/features/exercises/components/exercise-detail-header";
import { ExerciseSummaryCards } from "@/features/exercises/components/exercise-summary-cards";
import { ExerciseMetricCharts } from "@/features/exercises/components/exercise-metric-charts";
import {
  ExerciseWorkoutCards,
  type ExerciseWorkoutEntry,
} from "@/features/exercises/components/exercise-workout-cards";
import { ExerciseHistorical1RmCard } from "@/features/exercises/components/exercise-historical-1rm";
import {
  AccountGoalsCard,
  ExerciseGoalsCard,
} from "@/features/exercises/components/exercise-goals-card";
import type { GoalScope } from "@/features/exercises/utils/exercise-goals";

export interface ExerciseDetailProps {
  exercise: ExerciseExerciseDetailExerciseResponse;
  exerciseSets: ExerciseExerciseWithSetsResponse[];
  exerciseId: number;
  goalScope: GoalScope;
  isDemoMode: boolean;
  sortOrder: "asc" | "desc";
  itemsPerPage: number;
  page?: number;
  suggestedMatch?: string;
  onDismissMatch: () => void;
  onSortOrderChange: (sortOrder: "asc" | "desc") => void;
  onItemsPerPageChange: (itemsPerPage: number) => void;
  onPageChange: (page: number) => void;
}

export function ExerciseDetail({
  exercise,
  exerciseSets,
  exerciseId,
  goalScope,
  isDemoMode,
  sortOrder,
  itemsPerPage,
  page,
  suggestedMatch,
  onDismissMatch,
  onSortOrderChange,
  onItemsPerPageChange,
  onPageChange,
}: ExerciseDetailProps) {
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const [activeDialog, setActiveDialog] = useState<"edit" | "delete" | null>(
    null,
  );

  const safeExerciseSets = useMemo(
    () => (Array.isArray(exerciseSets) ? exerciseSets : []),
    [exerciseSets],
  );

  const {
    totalSets,
    uniqueWorkouts,
    averageWeight,
    maxWeight,
    averageVolume,
    maxVolume,
  } = useMemo(() => {
    const count = safeExerciseSets.length;
    if (count === 0) {
      return {
        totalSets: 0,
        uniqueWorkouts: 0,
        averageWeight: 0,
        maxWeight: 0,
        averageVolume: 0,
        maxVolume: 0,
      };
    }
    const workoutIds = new Set<number>();
    let sumWeight = 0;
    let peakWeight = 0;
    let sumVolume = 0;
    let peakVolume = 0;
    for (const set of safeExerciseSets) {
      workoutIds.add(set.workout_id);
      const weight = set.weight || 0;
      sumWeight += weight;
      if (weight > peakWeight) peakWeight = weight;
      sumVolume += set.volume;
      if (set.volume > peakVolume) peakVolume = set.volume;
    }
    return {
      totalSets: count,
      uniqueWorkouts: workoutIds.size,
      averageWeight: sumWeight / count,
      maxWeight: peakWeight,
      averageVolume: Math.round(sumVolume / count),
      maxVolume: peakVolume,
    };
  }, [safeExerciseSets]);

  const sortedExerciseSets = useMemo(
    () => sortByExerciseAndSetOrder(safeExerciseSets),
    [safeExerciseSets],
  );

  const workoutEntries = useMemo<ExerciseWorkoutEntry[]>(() => {
    const groups = new Map<
      number,
      {
        workoutId: number;
        date: string;
        notes: string | null;
        sets: ExerciseExerciseWithSetsResponse[];
      }
    >();
    const ordered: ExerciseWorkoutEntry[] = [];

    sortedExerciseSets.forEach((set) => {
      let group = groups.get(set.workout_id);
      if (!group) {
        group = {
          workoutId: set.workout_id,
          date: set.workout_date,
          notes: set.workout_notes || null,
          sets: [],
        };
        groups.set(set.workout_id, group);
        ordered.push(group);
      }
      group.sets.push(set);
    });

    return ordered;
  }, [sortedExerciseSets]);

  const sortedWorkouts = useMemo(() => {
    const direction = sortOrder === "asc" ? 1 : -1;
    return [...workoutEntries].sort((a, b) => {
      const aTime = new Date(a.date).getTime();
      const bTime = new Date(b.date).getTime();
      return (aTime - bTime) * direction;
    });
  }, [sortOrder, workoutEntries]);

  const totalPages = Math.max(
    1,
    Math.ceil(sortedWorkouts.length / itemsPerPage),
  );
  const currentPage = Math.min(Math.max(1, page ?? 1), totalPages);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const pagedWorkouts = sortedWorkouts.slice(
    startIndex,
    startIndex + itemsPerPage,
  );

  const exerciseName = exercise.name;

  const catalog = useExerciseCatalog({
    isEnabled: !isDemoMode && suggestedMatch !== undefined,
  });
  const suggestedEntry =
    catalog.status === "ready" &&
    // Never offer to replace a different match.
    (!exercise.catalog || exercise.catalog.id === suggestedMatch)
      ? catalog.entries.find((entry) => entry.id === suggestedMatch)
      : undefined;

  const handleOpenEditDialog = (event?: MouseEvent<HTMLButtonElement>) => {
    editTriggerRef.current = event?.currentTarget ?? null;
    setActiveDialog("edit");
  };

  const handleOpenDeleteDialog = (event?: MouseEvent<HTMLButtonElement>) => {
    deleteTriggerRef.current = event?.currentTarget ?? null;
    setActiveDialog("delete");
  };

  return (
    <main id="main-content">
      <div className="max-w-2xl mx-auto space-y-6 px-4 pb-8">
        <ExerciseDetailHeader
          exerciseName={exerciseName}
          onEdit={handleOpenEditDialog}
          onDelete={handleOpenDeleteDialog}
        />

        {suggestedEntry && (
          <CatalogLinkOffer
            exercise={exercise}
            entry={suggestedEntry}
            isLinked={Boolean(exercise.catalog)}
            onDismiss={onDismissMatch}
          />
        )}

        {featureFlags.exerciseAnimations && exercise.catalog && (
          <ExerciseDemonstration
            key={exerciseId}
            catalog={exercise.catalog}
          />
        )}

        {!isDemoMode && (
          <>
            <ExerciseClassification
              exerciseId={exerciseId}
              catalog={exercise.catalog}
            />
            <ExerciseMuscles
              exerciseId={exerciseId}
              exerciseName={exerciseName}
              catalog={exercise.catalog}
              muscles={exercise.muscles}
            />
          </>
        )}

        <ExerciseHistorical1RmCard
          exercise={exercise}
          exerciseId={exerciseId}
          exerciseSets={safeExerciseSets}
          isDemoMode={isDemoMode}
        />

        {goalScope.kind === "account" ? (
          <AccountGoalsCard
            userId={goalScope.id}
            scope={goalScope}
            exerciseId={exerciseId}
            exerciseName={exerciseName}
          />
        ) : (
          <ExerciseGoalsCard
            scope={goalScope}
            exerciseId={exerciseId}
            exerciseName={exerciseName}
          />
        )}

        <ExerciseSummaryCards
          totalSets={totalSets}
          uniqueWorkouts={uniqueWorkouts}
          averageWeight={averageWeight}
          maxWeight={maxWeight}
          averageVolume={averageVolume}
          maxVolume={maxVolume}
        />

        <ExerciseMetricCharts
          exerciseId={exerciseId}
          exerciseSets={safeExerciseSets}
          isDemoMode={isDemoMode}
        />

        <div className="space-y-4">
          <h2 className="text-xl font-semibold">Workouts</h2>
          <div className="flex items-end justify-between gap-4 px-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Sort Order
              </Label>
              <Toggle
                pressed={sortOrder === "asc"}
                onPressedChange={(pressed) =>
                  onSortOrderChange(pressed ? "asc" : "desc")
                }
                aria-label={`Sort order: ${sortOrder === "asc" ? "Ascending" : "Descending"}`}
                className="inline-flex items-center justify-center gap-2 px-3 py-1.5"
              >
                <span className="text-sm">
                  {sortOrder === "asc" ? "Ascending" : "Descending"}
                </span>
                {sortOrder === "asc" ? (
                  <ArrowUpNarrowWide className="w-4 h-4 opacity-70" />
                ) : (
                  <ArrowDownWideNarrow className="w-4 h-4 opacity-70" />
                )}
              </Toggle>
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="items-per-page"
                className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                Show
              </Label>
              <div className="flex items-center gap-2">
                <Select
                  value={String(itemsPerPage)}
                  onValueChange={(value) => onItemsPerPageChange(Number(value))}
                >
                  <SelectTrigger
                    id="items-per-page"
                    className="h-8 w-[70px]"
                  >
                    <SelectValue placeholder="10" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10</SelectItem>
                    <SelectItem value="20">20</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                  </SelectContent>
                </Select>
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  per page
                </span>
              </div>
            </div>
          </div>

          <ExerciseWorkoutCards workouts={pagedWorkouts} />
        </div>

        <PaginationControl
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={onPageChange}
        />
        <ExerciseEditDialog
          triggerRef={editTriggerRef}
          isOpen={activeDialog === "edit"}
          onOpenChange={(open) => setActiveDialog(open ? "edit" : null)}
          exerciseId={exerciseId}
          exerciseName={exerciseName}
          isDemoMode={isDemoMode}
        />
        <ExerciseDeleteDialog
          triggerRef={deleteTriggerRef}
          userId={exercise.user_id}
          isOpen={activeDialog === "delete"}
          onOpenChange={(open) => setActiveDialog(open ? "delete" : null)}
          exerciseId={exerciseId}
          isDemoMode={isDemoMode}
        />
      </div>
    </main>
  );
}
