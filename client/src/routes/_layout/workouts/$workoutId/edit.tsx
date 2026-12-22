import { createFileRoute } from "@tanstack/react-router";
import { parseWorkoutRouteId } from "@/features/workouts/utils/workout-route-id";
import {
  EditWorkoutRouteComposition,
  preloadEditWorkoutRouteData,
} from "@/features/workouts/pages/workout-route-composition";
import { workoutEditorSearchValidator } from "@/lib/route-search-validation";

export const Route = createFileRoute("/_layout/workouts/$workoutId/edit")({
  staticData: { title: "Edit Workout" },
  validateSearch: workoutEditorSearchValidator,
  params: {
    parse: (params) => ({ workoutId: parseWorkoutRouteId(params.workoutId) }),
  },
  loader: async ({ context, params }): Promise<{ workoutId: number }> => {
    return preloadEditWorkoutRouteData({
      ...context,
      workoutId: params.workoutId,
    });
  },
  component: RouteComponent,
});

function RouteComponent() {
  const { workoutId } = Route.useLoaderData();
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();

  return (
    <EditWorkoutRouteComposition
      key={JSON.stringify([user?.id ?? null, workoutId])}
      user={user}
      workoutId={workoutId}
      search={search}
    />
  );
}
