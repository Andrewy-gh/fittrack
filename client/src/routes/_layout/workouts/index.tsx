import { noop } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  getWorkoutContributionQueryOptions,
  getWorkoutListQueryOptions,
} from "@/features/workouts/api/workout-query-options";
import { WorkoutsPage } from "@/features/workouts/pages/workouts-page";
import { workoutsSearchValidator } from "@/lib/route-search-validation";
import { clearDemoData, initializeDemoData } from "@/lib/demo-data/storage";

export const Route = createFileRoute("/_layout/workouts/")({
  staticData: { title: "Workouts" },
  validateSearch: workoutsSearchValidator,
  loaderDeps: ({ search }) => ({ draft: search.draft }),
  loader: async ({ context, deps }) => {
    const user = context.user;

    if (user) {
      clearDemoData();
      // A proposal may have been logged on another device since the last visit.
      const history = context.queryClient
        .query({
          ...getWorkoutListQueryOptions(user),
          staleTime: deps.draft ? 0 : Infinity,
        })
        .catch(noop);
      void context.queryClient
        .query({
          ...getWorkoutContributionQueryOptions(user),
          staleTime: Infinity,
        })
        .catch(noop);
      if (deps.draft && navigator.onLine) await history;
    } else {
      initializeDemoData();
      void context.queryClient
        .query({ ...getWorkoutListQueryOptions(user), staleTime: Infinity })
        .catch(noop);
    }
  },
  component: RouteComponent,
});

function RouteComponent() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();

  return (
    <WorkoutsPage
      user={user}
      search={search}
    />
  );
}
