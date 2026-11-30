import { Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Copy, Edit, Trash } from "lucide-react";
import { DeleteDialog } from "@/features/workouts/components/form/delete-dialog";
import type {
  RecommendationSnapshot,
  WorkoutWorkoutWithSetsResponse,
} from "@/client";
import { WorkoutDetailExercises } from "@/features/workouts/components/workout-detail-exercises";
import { WorkoutDetailHeader } from "@/features/workouts/components/workout-detail-header";
import { WorkoutDetailSummaryCards } from "@/features/workouts/components/workout-detail-summary-cards";
import { WorkoutNotesCard } from "@/features/workouts/components/workout-notes-card";
import { buildWorkoutDraftFromHistory } from "@/features/workouts/utils/workout-insights";
import {
  type WorkoutDraftStorage,
  withWorkoutDraftLock,
  workoutDraftStorage,
} from "@/lib/local-storage";
import { toast } from "sonner";
import { SavedRecommendations } from "@/features/workouts/components/saved-recommendations";
import { featureFlags } from "@/lib/feature-flags";

type WorkoutDetailProps = {
  workout: WorkoutWorkoutWithSetsResponse[];
  recommendations: RecommendationSnapshot[];
};

type WorkoutDetailBaseProps = WorkoutDetailProps & {
  headerActions?: ReactNode;
  dialogSlot?: ReactNode;
};

function WorkoutDetailBase({
  workout,
  recommendations,
  headerActions,
  dialogSlot,
}: WorkoutDetailBaseProps) {
  if (workout.length === 0) {
    return (
      <main>
        <div className="max-w-lg mx-auto space-y-6 px-4 pb-8">
          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">
              No workout data available.
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  const uniqueExercises = new Set(workout.map((w) => w.exercise_id)).size;
  const totalSets = workout.length;
  const totalReps = workout.reduce((sum, w) => sum + (w.reps || 0), 0);
  const totalVolume = workout.reduce((sum, w) => sum + (w.volume || 0), 0);

  const workoutDate = workout[0]?.workout_date;
  const workoutFocus = workout[0]?.workout_focus;
  const workoutNotes = workout[0]?.workout_notes;

  return (
    <main>
      <div className="max-w-lg mx-auto space-y-6 px-4 pb-8">
        <WorkoutDetailHeader
          workoutDate={workoutDate}
          workoutFocus={workoutFocus}
          actions={headerActions}
        />
        <WorkoutNotesCard
          title="Workout Notes"
          note={workoutNotes}
          dateLabel={workoutDate}
        />
        <WorkoutDetailSummaryCards
          uniqueExercises={uniqueExercises}
          totalSets={totalSets}
          totalReps={totalReps}
          totalVolume={totalVolume}
        />
        <WorkoutDetailExercises workout={workout} />
        {featureFlags.trainingGuidance && (
          <SavedRecommendations recommendations={recommendations} />
        )}
        {dialogSlot}
      </div>
    </main>
  );
}

export function WorkoutDetailEditable({
  workout,
  recommendations,
  draftStorage = workoutDraftStorage,
}: WorkoutDetailProps & { draftStorage?: WorkoutDraftStorage }) {
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_layout/workouts/$workoutId/" });

  if (workout.length === 0) {
    return (
      <WorkoutDetailBase
        workout={workout}
        recommendations={recommendations}
      />
    );
  }
  const workoutId = workout[0]?.workout_id ?? 0;

  const handleOpenDeleteDialog = () => {
    setIsDeleteDialogOpen(true);
  };

  const handleRepeatAsNew = async () => {
    const draftBeforeConfirm = draftStorage.load(user?.id);
    const hasDraft = draftBeforeConfirm !== null;
    if (
      hasDraft &&
      !confirm("Replace your current workout draft with this workout?")
    ) {
      return;
    }

    const nextDraft = buildWorkoutDraftFromHistory(workout);
    const saved = await withWorkoutDraftLock(draftStorage, user?.id, () => {
      if (
        JSON.stringify(draftStorage.load(user?.id)) !==
        JSON.stringify(draftBeforeConfirm)
      )
        return false;
      return draftStorage.save(nextDraft, user?.id) !== false;
    });
    if (!saved) {
      toast.error("Couldn’t replace the workout in progress. Try again.");
      return;
    }
    toast.success("Workout copied into a new draft");
    navigate({ to: "/workouts/new" });
  };

  return (
    <WorkoutDetailBase
      workout={workout}
      recommendations={recommendations}
      headerActions={
        <>
          <Button
            size="sm"
            variant="outline"
            onClick={handleRepeatAsNew}
          >
            <Copy className="mr-2 hidden h-4 w-4 md:block" />
            Repeat
          </Button>
          <Button
            size="sm"
            variant="outline"
            asChild
          >
            <Link
              to="/workouts/$workoutId/edit"
              params={{ workoutId }}
            >
              <Edit className="mr-2 hidden h-4 w-4 md:block" />
              Edit
            </Link>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleOpenDeleteDialog}
          >
            <Trash className="mr-2 hidden h-4 w-4 md:block" />
            Delete
          </Button>
        </>
      }
      dialogSlot={
        <DeleteDialog
          isOpen={isDeleteDialogOpen}
          onOpenChange={setIsDeleteDialogOpen}
          workoutId={workoutId}
        />
      }
    />
  );
}
