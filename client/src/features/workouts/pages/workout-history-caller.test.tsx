import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
  Outlet,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { queryClient } from "@/lib/api/api";
import { routeTree } from "@/routeTree.gen";
import { getWorkoutByIdQueryOptions } from "@/features/workouts/api/workout-query-options";
import { Route as LayoutRoute } from "@/routes/_layout";

// Exercise the real route loaders and views, excluding the account-menu shell.
const layout = LayoutRoute.options.component;
beforeEach(() => {
  LayoutRoute.update({ component: Outlet });
  window.scrollTo = () => undefined;
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });
});
afterEach(() => {
  LayoutRoute.update({ component: layout });
  queryClient.clear();
});

it("retires cached controls during refresh and hides cached notes after a missing detail", async () => {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/workouts/1"] }),
    context: { queryClient, user: null },
    defaultErrorComponent: () => <p>Detail unavailable</p>,
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByRole("button", { name: "Repeat" }, { timeout: 15000 }),
  ).toBeVisible();
  const options = getWorkoutByIdQueryOptions(null, 1);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let refresh!: Promise<unknown>;
  await act(async () => {
    refresh = queryClient.fetchQuery({
      ...options,
      staleTime: 0,
      retry: false,
      queryFn: async () => {
        await pending;
        return {
          sets: [],
          recommendations: [],
          summary: {
            id: 1,
            date: "2026-01-01",
            notes: "Felt strong today, good depth on squats",
          },
        };
      },
    });
  });
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Repeat" })).toBeNull(),
  );
  expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  await act(async () => {
    finish();
    await refresh;
  });
  expect(
    await screen.findByText("No exercises in this workout."),
  ).toBeVisible();
  const notes = "Felt strong today, good depth on squats";
  expect(screen.getByText(notes)).toBeVisible();
  await act(async () => {
    await queryClient
      .fetchQuery({
        ...options,
        staleTime: 0,
        retry: false,
        queryFn: async () => {
          throw new Error("Workout not found");
        },
      })
      .catch(() => undefined);
  });
  await waitFor(() => expect(screen.queryByText(notes)).toBeNull());
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
}, 30000);

it("keeps a demo workout and its notes after the editor removes the last exercise", async () => {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/workouts/1/edit"] }),
    context: { queryClient, user: null },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole(
      "button",
      { name: "Delete Barbell Squat" },
      { timeout: 15000 },
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete Deadlift" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByText("No exercises in this workout."),
  ).toBeVisible();
  expect(
    screen.getByText("Felt strong today, good depth on squats"),
  ).toBeVisible();
  expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Repeat" })).toBeNull();
  expect(router.state.location.pathname).toMatch(/^\/workouts\/1\/?$/);
  await act(async () => {
    await router.navigate({
      to: "/workouts/$workoutId/edit",
      params: { workoutId: 1 },
    });
  });
  expect(
    await screen.findByText("No exercises in this workout."),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(router.state.location.pathname).toMatch(/^\/workouts\/1\/?$/);
}, 30000);
