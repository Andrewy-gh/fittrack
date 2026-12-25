import { transferableAbortController } from "node:util";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/client/client.gen";
import { queryClient } from "@/lib/api/api";
import "../test/preload-workout-fields";
import { createAppRouter } from "@/router";
import userEvent from "@testing-library/user-event";
import { WorkoutsPage } from "./workouts-page";
import { workoutsSearchValidator } from "@/lib/route-search-validation";
import {
  getWorkoutsFocusQueryOptions,
  getWorkoutContributionQueryOptions,
  getWorkoutByIdQueryOptions,
} from "../api/workout-query-options";
import {
  EditWorkoutRouteComposition,
  preloadEditWorkoutRouteData,
} from "./workout-route-composition";

vi.mock("@/stack", () => ({
  stackClientApp: {
    getUser: async () => ({
      id: "owner",
      getAuthJson: async () => ({ accessToken: "owner" }),
    }),
  },
}));
vi.mock("@stackframe/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@stackframe/react")>()),
  useUser: () => null,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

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
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("scrollTo", () => {});
  queryClient.clear();
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: Infinity },
  });
  serverSets = [row];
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

it("previews all matching workouts, cancels locally, then refreshes the active filter, picker and analytics after a merge", async () => {
  const actor = userEvent.setup();
  const writes: unknown[] = [];
  let names = [...Array<string>(11).fill("Push"), "all", "Other"];
  client.setConfig({
    fetch: async (req) => {
      if (!(req instanceof Request)) throw new Error("Expected Request");
      switch (new URL(req.url).pathname) {
        case "/api/assistant-drafts":
          return Response.json([]);
        case "/api/workouts":
          return Response.json(
            names.map((workout_focus, id) => ({
              id: id + 1,
              workout_focus,
              date: row.workout_date,
              created_at: row.workout_date,
              user_id: user.id,
            })),
          );
        case "/api/workouts/focus-values":
          return Response.json([...new Set(names)]);
        case "/api/workouts/contribution-data":
          return Response.json({ days: [{ workouts: [{ focus: names[0] }] }] });
        case "/api/workouts/focus-values/rename":
          writes.push(await req.json());
          names = names.map((name) => (name === "Push" ? "all" : name));
          return new Response(null, { status: 204 });
        default:
          throw new Error("Unexpected request");
      }
    },
  });
  const suggestions = () =>
    queryClient.fetchQuery(getWorkoutsFocusQueryOptions(user));
  const analytics = () =>
    queryClient.fetchQuery(getWorkoutContributionQueryOptions(user));
  expect(await suggestions()).toContain("Push");
  expect(await analytics()).toMatchObject({
    days: [{ workouts: [{ focus: "Push" }] }],
  });
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: "/workouts/",
    validateSearch: workoutsSearchValidator,
    component: () => (
      <WorkoutsPage
        user={user}
        search={list.useSearch()}
      />
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([list]),
    history: createMemoryHistory({
      initialEntries: ["/workouts?focusArea=Push&itemsPerPage=10"],
    }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  async function review(name: string) {
    await actor.click(
      await screen.findByRole("button", { name: "Rename focus" }),
    );
    const input = screen.getByLabelText("New name");
    await actor.type(input, name);
    await actor.click(screen.getByRole("button", { name: "Review changes" }));
    expect(screen.getByText("11 saved workouts")).toBeVisible();
  }
  await review("Upper");
  await actor.keyboard("{Enter}");
  expect(writes).toEqual([]);
  const wasOnline = onlineManager.isOnline();
  try {
    act(() => onlineManager.setOnline(false));
    await actor.click(screen.getByRole("button", { name: "Confirm rename" }));
    expect(screen.getByText(/You’re offline/)).toBeVisible();
    await actor.click(screen.getByRole("button", { name: "Cancel" }));
  } finally {
    act(() => onlineManager.setOnline(wasOnline));
  }
  await review("all");
  expect(writes).toEqual([]);
  await actor.click(screen.getByRole("button", { name: "Confirm merge" }));
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({ exactFocus: "all" }),
  );
  expect(writes).toEqual([
    { source: "Push", destination: "all", expectedCount: 11 },
  ]);
  expect(screen.queryByText("OTHER")).not.toBeInTheDocument();
  expect(await suggestions()).toEqual(["all", "Other"]);
  expect(await analytics()).toMatchObject({
    days: [{ workouts: [{ focus: "all" }] }],
  });
  await actor.click(screen.getByRole("button", { name: "Rename focus" }));
  expect(screen.getByLabelText("Saved focus")).toHaveValue("all");
  expect(
    screen.queryByRole("option", { name: /Push/ }),
  ).not.toBeInTheDocument();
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

it("keeps Edit available after hover and opens the editor with fresh sets on click", async () => {
  const router = createAppRouter(user);
  router.update({
    history: createMemoryHistory({ initialEntries: ["/workouts/42"] }),
    context: { queryClient, user },
    scrollRestoration: false,
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const edit = await screen.findByRole("link", { name: "Edit" });

  // An independent tab changes the set. Keep the next workout read pending
  // long enough to overlap with the user's hover and click.
  let releaseResponse = () => {};
  const response = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let readStarted = false;
  const fetch = client.getConfig().fetch;
  if (!fetch) throw new Error("Expected fixture transport");
  serverSets = [{ ...row, reps: 8 }];
  client.setConfig({
    fetch: async (input, init) => {
      if (
        input instanceof Request &&
        new URL(input.url).pathname === "/api/workouts/42"
      ) {
        readStarted = true;
        await response;
      }
      return fetch(input, init);
    },
  });

  try {
    await act(async () => {
      fireEvent.mouseEnter(edit);
      // Intent preloading is delayed, unlike the click itself.
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(edit).toBeVisible();

    fireEvent.click(edit);
    await waitFor(() => expect(readStarted).toBe(true));
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();

    releaseResponse();
    // The first render also loads the editor chunk on a cold route.
    const save = await screen.findByRole(
      "button",
      { name: "Save" },
      { timeout: 4000 },
    );
    expect(save).toBeVisible();
    expect(
      screen.getByRole("button", { name: /bench press: 1 sets?, 800 volume/i }),
    ).toBeVisible();
  } finally {
    releaseResponse();
  }
});

it("keeps rejected edits on screen, then discards them for the newer version", async () => {
  let version = 3;
  const writes: { expectedVersion?: number }[] = [];
  const fetch = client.getConfig().fetch;
  if (!fetch) throw new Error("Expected fixture transport");
  client.setConfig({
    fetch: async (input, init) => {
      if (
        input instanceof Request &&
        new URL(input.url).pathname === "/api/workouts/42"
      ) {
        if (input.method === "GET")
          return Response.json({
            sets: serverSets,
            recommendations: [],
            version,
          });
        const body = await input.json();
        writes.push(body);
        return body.expectedVersion === version
          ? new Response(null, { status: 204 })
          : Response.json({ message: "Changed elsewhere" }, { status: 409 });
      }
      return fetch(input, init);
    },
  });
  const router = createAppRouter(user);
  router.update({
    history: createMemoryHistory({ initialEntries: ["/workouts/42/edit"] }),
    context: { queryClient, user },
    scrollRestoration: false,
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const actor = userEvent.setup();
  await actor.click(
    await screen.findByRole("button", { name: /^Notes/ }, { timeout: 10000 }),
  );
  await actor.type(screen.getByRole("textbox"), "My edit");
  await actor.keyboard("{Escape}");

  // Another device saves first.
  version = 4;
  serverSets = [{ ...row, reps: 8, workout_notes: "Their edit" }];
  await actor.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]?.expectedVersion).toBe(3);

  // Refetching the newer version must not make the old edits look current.
  await waitFor(() =>
    expect(
      queryClient.getQueryData(getWorkoutByIdQueryOptions(user, 42).queryKey),
    ).toMatchObject({ version: 4 }),
  );
  expect(screen.getByRole("button", { name: /^Notes My edit/ })).toBeVisible();
  await actor.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1]?.expectedVersion).toBe(3);

  await actor.click(screen.getByRole("button", { name: "Clear" }));
  await actor.click(
    await screen.findByRole("button", { name: "Discard edits" }),
  );
  expect(
    await screen.findByRole("button", { name: /^Notes Their edit/ }),
  ).toBeVisible();
  await actor.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes[2]?.expectedVersion).toBe(4);
}, 30000);
