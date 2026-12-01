import { transferableAbortController } from "node:util";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/client/client.gen";
import { queryClient } from "@/lib/api/api";
import { getWorkoutByIdQueryOptions } from "../api/workout-query-options";
import {
  EditWorkoutRouteComposition,
  preloadEditWorkoutRouteData,
} from "./workout-route-composition";
import { useNewWorkoutFormWorkflow } from "../hooks/use-new-workout-form-workflow";
import { createWorkoutDraftStorage } from "@/lib/local-storage";

vi.mock("@/stack", () => ({
  stackClientApp: {
    getUser: async () => ({
      id: "owner",
      getAuthJson: async () => ({ accessToken: "owner" }),
    }),
  },
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

const user = {
  id: "owner",
  displayName: "Owner",
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
};
const row = {
  workout_id: 42,
  workout_date: "2026-06-12",
  workout_notes: "",
  workout_focus: "Push",
  exercise_id: 1,
  exercise_name: "Bench Press",
  exercise_order: 0,
  set_id: 10,
  set_order: 0,
  reps: 5,
  weight: 100,
  set_type: "working",
  volume: 500,
};
let serverSets = [row];
const originalConfig = client.getConfig();

beforeEach(() => {
  queryClient.clear();
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: Infinity },
  });
  serverSets = [row];
  toastError.mockReset();
  vi.stubGlobal("AbortController", transferableAbortController().constructor);
  client.setConfig({
    fetch: async (input) => {
      if (!(input instanceof Request)) throw new Error("Expected Request");
      const path = new URL(input.url).pathname;
      if (path === "/api/workouts/42")
        return Response.json({ sets: serverSets, recommendations: [] });
      if (path === "/api/exercises" || path.endsWith("/focus-values"))
        return Response.json([]);
      throw new Error(`Unexpected request: ${path}`);
    },
  });
});
afterEach(() => {
  queryClient.clear();
  client.setConfig(originalConfig);
  vi.unstubAllGlobals();
});

async function warmWorkout() {
  const result = await queryClient.fetchQuery(
    getWorkoutByIdQueryOptions(user, 42),
  );
  expect(result.sets).toHaveLength(1);
  // An independent tab changes the server without invalidating this tab's cache.
  serverSets = [];
}

it("direct edit navigation does not offer stale exercises or saving after another tab empties the workout", async () => {
  await warmWorkout();
  await preloadEditWorkoutRouteData({ queryClient, user, workoutId: 42 });
  expect(
    queryClient.getQueryData(getWorkoutByIdQueryOptions(user, 42).queryKey),
  ).toMatchObject({ sets: [] });
  const root = createRootRoute();
  const edit = createRoute({
    getParentRoute: () => root,
    path: "/workouts/$workoutId/edit",
    loader: () =>
      preloadEditWorkoutRouteData({ queryClient, user, workoutId: 42 }),
    component: () => (
      <EditWorkoutRouteComposition
        user={user}
        workoutId={42}
        search={{}}
      />
    ),
  });
  const detail = createRoute({
    getParentRoute: () => root,
    path: "/workouts/$workoutId",
    component: () => <p>Workout details</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([edit, detail]),
    history: createMemoryHistory({ initialEntries: ["/workouts/42/edit"] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Workout details")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /edit bench press/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^save$/i }),
  ).not.toBeInTheDocument();
});

it("confirming a template preserves the current draft when another tab emptied its workout", async () => {
  await warmWorkout();
  const entries = new Map<string, string>();
  const storage = createWorkoutDraftStorage({
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  });
  storage.save(
    {
      date: "2026-06-13T10:00:00Z",
      exercises: [
        { name: "Squat", sets: [{ reps: 5, weight: 50, setType: "working" }] },
      ],
    },
    user.id,
  );
  function Form() {
    const workflow = useNewWorkoutFormWorkflow({
      user,
      exercises: [],
      newWorkoutContext: { focusTemplates: [] },
      draftStorage: storage,
    });
    return (
      <>
        <p>
          {workflow.form.state.values.exercises
            .map((exercise) => exercise.name)
            .join(", ")}
        </p>
        <button onClick={() => workflow.repeatWorkout(42)}>
          Choose template
        </button>
        {workflow.pendingTemplateWorkoutId !== null && (
          <button onClick={() => workflow.replaceDraftWithPendingTemplate()}>
            Replace draft
          </button>
        )}
      </>
    );
  }
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/workouts/new",
    component: Form,
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/workouts/new"] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Choose template" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Replace draft" }));
  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith(
      "This workout has no exercises to repeat.",
    ),
  );
  expect(screen.getByText("Squat")).toBeInTheDocument();
  expect(screen.queryByText("Bench Press")).not.toBeInTheDocument();
  expect(storage.load(user.id)?.exercises[0]?.name).toBe("Squat");
});
