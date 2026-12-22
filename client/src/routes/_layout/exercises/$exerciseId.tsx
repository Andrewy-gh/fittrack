import { noop } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getExerciseDetailQueryOptions } from "@/features/exercises/api/exercise-query-options";
import { ExerciseDetailPage } from "@/features/exercises/pages/exercise-detail-page";
import { exerciseDetailSearchValidator } from "@/lib/route-search-validation";
import { initializeDemoData, clearDemoData } from "@/lib/demo-data/storage";

export const Route = createFileRoute("/_layout/exercises/$exerciseId")({
  staticData: { title: "Exercise Details" },
  validateSearch: exerciseDetailSearchValidator,
  params: {
    parse: (params) => {
      const exerciseId = parseInt(params.exerciseId, 10);
      if (isNaN(exerciseId) || !Number.isInteger(exerciseId)) {
        throw new Error("Invalid exerciseId");
      }
      return { exerciseId };
    },
  },
  loader: ({ context, params }) => {
    const exerciseId = params.exerciseId;
    const user = context.user;

    if (user) {
      // Authenticated: use API data
      clearDemoData();
      void context.queryClient
        .query({
          ...getExerciseDetailQueryOptions(user, exerciseId),
          staleTime: Infinity,
        })
        .catch(noop);
    } else {
      // Demo mode: use localStorage
      initializeDemoData();
      void context.queryClient
        .query({
          ...getExerciseDetailQueryOptions(user, exerciseId),
          staleTime: Infinity,
        })
        .catch(noop);
    }

    return { exerciseId };
  },
  component: RouteComponent,
});

function RouteComponent() {
  const { exerciseId } = Route.useLoaderData();
  const { user } = Route.useRouteContext();
  const { sortOrder, itemsPerPage, page } = Route.useSearch();

  return (
    <ExerciseDetailPage
      exerciseId={exerciseId}
      user={user}
      sortOrder={sortOrder}
      itemsPerPage={itemsPerPage}
      page={page}
    />
  );
}
