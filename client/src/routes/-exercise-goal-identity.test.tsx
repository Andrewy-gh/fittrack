import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ExerciseGoalsCard } from "@/features/exercises/components/exercise-goals-card";
import type { ApplicationUser } from "@/lib/application-user";
import {
  beginExerciseGoalEdit,
  saveExerciseGoalEdit,
} from "@/features/exercises/utils/exercise-goals";

const user = (id: string): ApplicationUser => ({
  id,
  displayName: null,
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
});
afterEach(() => localStorage.clear());

function GoalForUser({ current }: { current: ApplicationUser | null }) {
  return (
    <ExerciseGoalsCard
      scope={current ? { kind: "account", id: current.id } : { kind: "demo" }}
      exerciseId={1}
      exerciseName="Bench"
    />
  );
}

it("isolates a goal editor through router context account transitions", async () => {
  const a = user("route-a");
  const b = user("route-b");
  const lookup = { exerciseId: 1 };
  const scope = { kind: "account", id: a.id } as const;
  const edit = beginExerciseGoalEdit(scope, lookup, "lb");
  if (!edit) throw new Error("goal editor unavailable");
  expect(
    saveExerciseGoalEdit(scope, lookup, edit, {
      weight: "125",
      reps: "",
      frequency: "",
    }),
  ).toBe("ok");
  const root = createRootRouteWithContext<{ user: ApplicationUser | null }>()();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/exercise",
    component: () => {
      const { user: current } = route.useRouteContext();
      return <GoalForUser current={current} />;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/exercise"] }),
    context: { user: a },
  });
  const view = render(
    <RouterProvider
      router={router}
      context={{ user: a }}
    />,
  );
  expect(await screen.findByText("125 lb")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  view.rerender(
    <RouterProvider
      router={router}
      context={{ user: b }}
    />,
  );
  await router.invalidate();
  await waitFor(() =>
    expect(screen.queryByText("125 lb")).not.toBeInTheDocument(),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("No goal set")).toBeInTheDocument();
  view.rerender(
    <RouterProvider
      router={router}
      context={{ user: null }}
    />,
  );
  await router.invalidate();
  expect(screen.queryByText("125 lb")).not.toBeInTheDocument();
  view.rerender(
    <RouterProvider
      router={router}
      context={{ user: a }}
    />,
  );
  await router.invalidate();
  expect(await screen.findByText("125 lb")).toBeInTheDocument();
});
