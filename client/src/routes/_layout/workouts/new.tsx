import { createFileRoute } from "@tanstack/react-router";
import {
  NewWorkoutRouteComposition,
  preloadNewWorkoutRouteData,
} from "@/features/workouts/pages/workout-route-composition";
import { newWorkoutSearchValidator } from "@/lib/route-search-validation";

export const Route = createFileRoute("/_layout/workouts/new")({
  staticData: { title: "New Workout" },
  validateSearch: newWorkoutSearchValidator,
  loader: async ({ context }) => {
    await preloadNewWorkoutRouteData(context);
  },
  component: RouteComponent,
});

function RouteComponent() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();

  return (
    <NewWorkoutRouteComposition
      user={user}
      search={search}
    />
  );
}
