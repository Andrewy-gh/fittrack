import { ExerciseClassification } from "./exercise-classification";
import { ExerciseDemonstration } from "./exercise-demonstration";
import { featureFlags } from "@/lib/feature-flags";
import { useMemo, useState } from "react";
import { ArrowDownAz, ArrowUpAz } from "lucide-react";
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
  onSortOrderChange,
  onItemsPerPageChange,
  onPageChange,
}: ExerciseDetailProps) {
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);

  const safeExerciseSets = Array.isArray(exerciseSets) ? exerciseSets : [];

  const totalSets = safeExerciseSets.length;
  const uniqueWorkouts = new Set(safeExerciseSets.map((set) => set.workout_id))
    .size;
  const weights = safeExerciseSets.map((set) => set.weight || 0);
  const volumes = safeExerciseSets.map((set) => set.volume);

  const averageWeight =
    totalSets > 0
      ? weights.reduce((sum, weight) => sum + weight, 0) / weights.length
      : 0;
  const maxWeight = totalSets > 0 ? Math.max(...weights) : 0;
  const averageVolume =
    totalSets > 0
      ? Math.round(
          volumes.reduce((sum, volume) => sum + volume, 0) / volumes.length,
        )
      : 0;
  const maxVolume = totalSets > 0 ? Math.max(...volumes) : 0;

  const sortedExerciseSets = sortByExerciseAndSetOrder(safeExerciseSets);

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

  const handleOpenEditDialog = () => {
    setIsEditDialogOpen(true);
  };

  const handleOpenDeleteDialog = () => {
    setIsDeleteDialogOpen(true);
  };

  return (
    <main>
      <div className="max-w-lg mx-auto space-y-6 px-4 pb-8">
        <ExerciseDetailHeader
          exerciseName={exerciseName}
          onEdit={handleOpenEditDialog}
          onDelete={handleOpenDeleteDialog}
        />

        {featureFlags.exerciseAnimations && exercise.catalog && (
          <ExerciseDemonstration
            key={exerciseId}
            catalog={exercise.catalog}
          />
        )}

        {!isDemoMode && (
          <ExerciseClassification
            exerciseId={exerciseId}
            catalog={exercise.catalog}
          />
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
              <Label className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Sort Order
              </Label>
              <Toggle
                pressed={sortOrder === "asc"}
                onPressedChange={(pressed) =>
                  onSortOrderChange(pressed ? "asc" : "desc")
                }
                aria-label="Toggle sort order"
                className="inline-flex items-center justify-center gap-2 px-3 py-1.5"
              >
                <span className="text-sm">
                  {sortOrder === "asc" ? "Ascending" : "Descending"}
                </span>
                {sortOrder === "asc" ? (
                  <ArrowUpAz className="w-4 h-4 opacity-70" />
                ) : (
                  <ArrowDownAz className="w-4 h-4 opacity-70" />
                )}
              </Toggle>
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="items-per-page"
                className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground"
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
          isOpen={isEditDialogOpen}
          onOpenChange={setIsEditDialogOpen}
          exerciseId={exerciseId}
          exerciseName={exerciseName}
          isDemoMode={isDemoMode}
        />
        <ExerciseDeleteDialog
          userId={exercise.user_id}
          isOpen={isDeleteDialogOpen}
          onOpenChange={setIsDeleteDialogOpen}
          exerciseId={exerciseId}
          isDemoMode={isDemoMode}
        />
      </div>
    </main>
  );
}
