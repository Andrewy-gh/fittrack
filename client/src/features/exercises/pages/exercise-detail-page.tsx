import { useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ApplicationUser } from "@/lib/application-user";

import { ExerciseDetail } from "@/features/exercises/components/exercise-detail";
import { getExerciseDetailQueryOptions } from "@/features/exercises/api/exercise-query-options";

type ExerciseDetailPageProps = {
  exerciseId: number;
  user: ApplicationUser | null;
  sortOrder?: "asc" | "desc";
  itemsPerPage?: number;
  page?: number;
  /** ID of a catalog entry to offer as this exercise's match. */
  suggestedMatch?: string;
};

export function ExerciseDetailPage({
  exerciseId,
  user,
  sortOrder,
  itemsPerPage,
  page,
  suggestedMatch,
}: ExerciseDetailPageProps) {
  const navigate = useNavigate({ from: "/exercises/$exerciseId" });

  const { data: exerciseDetail } = useSuspenseQuery(
    getExerciseDetailQueryOptions(user, exerciseId),
  );

  const normalizedSortOrder = sortOrder ?? "desc";
  const normalizedItemsPerPage = [10, 20, 50].includes(itemsPerPage ?? 10)
    ? (itemsPerPage ?? 10)
    : 10;

  const safeExerciseSets = Array.isArray(exerciseDetail?.sets)
    ? exerciseDetail.sets
    : [];

  return (
    <ExerciseDetail
      exercise={exerciseDetail.exercise}
      exerciseSets={safeExerciseSets}
      exerciseId={exerciseId}
      goalScope={
        user
          ? { kind: "account", id: user.id }
          : {
              kind: "demo",
              identity:
                "goal_id" in exerciseDetail.exercise &&
                typeof exerciseDetail.exercise.goal_id === "string"
                  ? exerciseDetail.exercise.goal_id
                  : undefined,
            }
      }
      isDemoMode={!user}
      sortOrder={normalizedSortOrder}
      itemsPerPage={normalizedItemsPerPage}
      page={page}
      suggestedMatch={suggestedMatch}
      onDismissMatch={() =>
        navigate({
          search: (prev) => ({ ...prev, suggestedMatch: undefined }),
          replace: true,
        })
      }
      onSortOrderChange={(nextSortOrder) =>
        navigate({
          search: (prev) => ({
            ...prev,
            sortOrder: nextSortOrder,
            page: 1,
          }),
        })
      }
      onItemsPerPageChange={(nextItemsPerPage) =>
        navigate({
          search: (prev) => ({
            ...prev,
            itemsPerPage: nextItemsPerPage,
            page: 1,
          }),
        })
      }
      onPageChange={(nextPage) =>
        navigate({
          search: (prev) => ({
            ...prev,
            page: nextPage,
          }),
        })
      }
    />
  );
}
