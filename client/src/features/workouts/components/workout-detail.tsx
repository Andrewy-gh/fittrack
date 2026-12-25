import { Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Copy, Edit, Trash } from "lucide-react";
import { DeleteDialog } from "@/features/workouts/components/form/delete-dialog";
import type {
  RecommendationSnapshot,
  WorkoutDateIntent,
  WorkoutWorkoutWithSetsResponse,
  WorkoutWorkoutHeader,
} from "@/client";
import { formatTime } from "../utils/timing";
import { WorkoutDetailExercises } from "@/features/workouts/components/workout-detail-exercises";
import { WorkoutDetailHeader } from "@/features/workouts/components/workout-detail-header";
import { WorkoutDetailSummaryCards } from "@/features/workouts/components/workout-detail-summary-cards";
import { WorkoutNotesCard } from "@/features/workouts/components/workout-notes-card";
import { buildWorkoutDraftFromHistory } from "@/features/workouts/utils/workout-insights";
import {
  type WorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";
import { toast } from "sonner";
import { SavedRecommendations } from "@/features/workouts/components/saved-recommendations";
import { featureFlags } from "@/lib/feature-flags";

type WorkoutDetailProps = {
  durationSeconds?: number;
  workout: WorkoutWorkoutWithSetsResponse[];
  recommendations: RecommendationSnapshot[];
  dateIntent?: WorkoutDateIntent | null;
  summary?: WorkoutWorkoutHeader;
};

type WorkoutDetailBaseProps = WorkoutDetailProps & {
  headerActions?: ReactNode;
};

function WorkoutDetailBase({
  workout,
  recommendations,
  dateIntent,
  summary,
  durationSeconds,
  headerActions,
}: WorkoutDetailBaseProps) {
  const uniqueExercises = new Set(workout.map((w) => w.exercise_id)).size;
  const totalSets = workout.length;
  const totalReps = workout.reduce((sum, w) => sum + (w.reps || 0), 0);
  const totalVolume = workout.reduce((sum, w) => sum + (w.volume || 0), 0);

  const workoutDate = workout[0]?.workout_date ?? summary?.date;
  const workoutFocus = workout[0]?.workout_focus ?? summary?.workout_focus;
  const workoutNotes = workout[0]?.workout_notes ?? summary?.notes;

  return (
    <main id="main-content">
      <div className="max-w-2xl mx-auto space-y-6 px-4 pb-8">
        <WorkoutDetailHeader
          workoutDate={workoutDate}
          dateIntent={dateIntent}
          workoutFocus={workoutFocus}
          actions={headerActions}
        />
        {durationSeconds != null && (
          <p className="text-sm font-medium">
            Workout time · {formatTime(durationSeconds)}
          </p>
        )}
        <WorkoutNotesCard
          title="Workout Notes"
          note={workoutNotes}
          dateLabel={workoutDate}
          dateIntent={dateIntent}
        />
        <WorkoutDetailSummaryCards
          uniqueExercises={uniqueExercises}
          totalSets={totalSets}
          totalReps={totalReps}
          totalVolume={totalVolume}
          workSeconds={workout.reduce(
            (total, set) => total + (set.timing?.seconds ?? 0),
            0,
          )}
          restSeconds={workout.reduce<number | undefined>(
            (total, set) =>
              set.timing?.restSeconds == null
                ? total
                : (total ?? 0) + set.timing.restSeconds,
            undefined,
          )}
        />
        {workout.length > 0 ? (
          <WorkoutDetailExercises workout={workout} />
        ) : (
          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">
              No exercises in this workout.
            </CardContent>
          </Card>
        )}
        {featureFlags.trainingGuidance && (
          <SavedRecommendations recommendations={recommendations} />
        )}
      </div>
    </main>
  );
}

/** Renders actions for the workout identity verified by the current route. */
export function WorkoutDetailEditable({
  workoutId,
  workout,
  recommendations,
  dateIntent,
  summary,
  durationSeconds,
  draftStorage = workoutDraftStorage,
}: WorkoutDetailProps & {
  workoutId: number;
  draftStorage?: WorkoutDraftStorage;
}) {
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_layout/workouts/$workoutId/" });

  const handleRepeatAsNew = () => {
    const hasDraft = draftStorage.load(user?.id) !== null;
    if (
      hasDraft &&
      !confirm("Replace your current workout draft with this workout?")
    ) {
      return;
    }

    const nextDraft = buildWorkoutDraftFromHistory(workout);
    if (!draftStorage.save(nextDraft, user?.id)) {
      toast.error("Could not store the workout draft on this device.");
      return;
    }
    toast.success("Workout copied into a new draft");
    navigate({ to: "/workouts/new" });
  };

  return (
    <DeleteDialog workoutId={workoutId}>
      <WorkoutDetailBase
        workout={workout}
        recommendations={recommendations}
        dateIntent={dateIntent}
        summary={summary}
        durationSeconds={durationSeconds}
        headerActions={
          <>
            {workout.length > 0 && (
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
                  {/* The edit loader refreshes the query that gates this link.
                    Wait for activation so a hover cannot unmount the click target. */}
                  <Link
                    to="/workouts/$workoutId/edit"
                    params={{ workoutId }}
                    preload={false}
                  >
                    <Edit className="mr-2 hidden h-4 w-4 md:block" />
                    Edit
                  </Link>
                </Button>
              </>
            )}
            <AlertDialogTrigger asChild>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive hover:text-destructive"
              >
                <Trash className="mr-2 hidden h-4 w-4 md:block" />
                Delete
              </Button>
            </AlertDialogTrigger>
          </>
        }
      />
    </DeleteDialog>
  );
}
