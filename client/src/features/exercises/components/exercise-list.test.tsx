import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/client/client.gen";
import { ExerciseDetailPage } from "@/features/exercises/pages/exercise-detail-page";
import { ExercisesPage } from "@/features/exercises/pages/exercises-page";
import { queryClient } from "@/lib/api/api";
import {
  clearDemoData,
  getAllExercises,
  initializeDemoData,
} from "@/lib/demo-data/storage";
import type { ExerciseExerciseResponse } from "@/client";
import { ExerciseList } from "./exercise-list";

const originalConfig = client.getConfig();
const catalog = [
  {
    id: "JM_Press",
    name: "JM Press",
    equipment: "barbell",
    primaryMuscles: ["triceps"],
    secondaryMuscles: [],
  },
  {
    id: "Hammer_Curls",
    name: "Hammer Curls",
    equipment: "dumbbell",
    primaryMuscles: ["biceps"],
    secondaryMuscles: [],
  },
  {
    id: "Overhead",
    name: "Standing Military Press",
    equipment: "barbell",
    primaryMuscles: ["shoulders"],
    secondaryMuscles: [],
  },
];
const library: ExerciseExerciseResponse[] = [
  { id: 7, name: "JM press", catalog_id: null },
  { id: 8, name: "Overhead press", catalog_id: "Overhead" },
].map((exercise) => ({
  ...exercise,
  user_id: "owner",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  historical_1rm: null,
  historical_1rm_source_workout_id: null,
  historical_1rm_updated_at: null,
}));
/** Answers everything except the catalog, which every signed-in list loads. */
const fetchExercise = vi.fn<typeof fetch>(async () => {
  throw new Error("Unexpected exercise request");
});

function mount(userId?: string) {
  if (userId) {
    vi.stubEnv("VITE_E2E_LOCAL_AUTH_ENABLED", "true");
    localStorage.setItem(
      "fittrack-local-e2e-auth",
      JSON.stringify({
        userId,
        email: "owner@example.test",
        displayName: "Owner",
      }),
    );
  }
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: "/exercises",
    component: () =>
      userId ? (
        <ExerciseList
          exercises={library}
          userId={userId}
        />
      ) : (
        <ExercisesPage user={null} />
      ),
  });
  const detail = createRoute({
    getParentRoute: () => root,
    path: "/exercises/$exerciseId",
    loader: ({ params }) => Number(params.exerciseId),
    component: () =>
      userId ? (
        <h1>Exercise page</h1>
      ) : (
        <ExerciseDetailPage
          exerciseId={detail.useLoaderData()}
          user={null}
        />
      ),
  });
  const router = createRouter({
    routeTree: root.addChildren([list, detail]),
    history: createMemoryHistory({ initialEntries: ["/exercises"] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const wasOnline = onlineManager.isOnline();

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  client.setConfig({
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      input instanceof Request && input.url.endsWith("/exercise-catalog")
        ? Response.json(catalog)
        : fetchExercise(input, init),
  });
  initializeDemoData();
});
afterEach(() => {
  clearDemoData();
  queryClient.clear();
  onlineManager.setOnline(wasOnline);
  client.setConfig(originalConfig);
  fetchExercise.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const dialogSearch = () =>
  within(screen.getByRole("dialog")).getByRole("textbox", { name: /^Search/ });
const openAdd = async (user: ReturnType<typeof userEvent.setup>) => {
  const trigger = await screen.findByRole("button", { name: "Add Exercise" });
  await user.click(trigger);
  return trigger;
};
async function lastBody() {
  const request = fetchExercise.mock.lastCall?.[0];
  if (!(request instanceof Request)) throw new Error("Expected a request");
  expect(request.method).toBe("POST");
  expect(request.headers.get("x-fittrack-dev-e2e-user")).toBe("owner");
  return request.json();
}

it("adds a searched-for exercise offline in demo mode and stays on the list", async () => {
  const user = userEvent.setup();
  const router = mount();

  await user.type(
    await screen.findByLabelText("Search your exercises"),
    " Zercher Squat ",
  );
  act(() => onlineManager.setOnline(false));
  await openAdd(user);
  expect(dialogSearch()).toHaveValue("Zercher Squat");
  expect(screen.queryByText(/catalog/i)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /^Create/ }));

  await screen.findByRole("heading", { name: "Zercher Squat" });
  const added = getAllExercises().find(({ name }) => name === "Zercher Squat");
  expect(added).toBeDefined();
  expect(router.state.location.pathname).toBe("/exercises");
  expect(fetchExercise).not.toHaveBeenCalled();

  expect(screen.getByLabelText("Search your exercises")).toHaveValue(
    " Zercher Squat ",
  );
  expect(
    await screen.findByRole("link", { name: "Zercher Squat" }),
  ).toBeVisible();
});

it("lists only the user's exercises and marks the linked one", async () => {
  mount("owner");
  expect(
    await screen.findByRole("link", {
      name: /Overhead press.*barbell.*Catalog/,
    }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "JM press" })).toBeVisible();
  expect(screen.getAllByRole("link")).toHaveLength(2);
});

it("carries an unmatched search into the catalog and saves the link", async () => {
  const user = userEvent.setup();
  fetchExercise.mockResolvedValueOnce(Response.json({ id: 42 }));
  const router = mount("owner");
  await user.type(
    await screen.findByLabelText("Search your exercises"),
    "hammer",
  );
  expect(screen.getByText("None of your exercises match.")).toBeVisible();
  await user.click(
    await screen.findByRole("button", { name: "See 1 in the catalog" }),
  );
  expect(dialogSearch()).toHaveValue("hammer");
  await user.click(
    screen.getByRole("button", { name: /^Add from catalog Hammer Curls/ }),
  );
  expect(await screen.findByText("Added Hammer Curls")).toBeVisible();
  expect(router.state.location.pathname).toBe("/exercises");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Search your exercises")).toHaveValue("hammer");
  await user.click(screen.getByRole("button", { name: "Add another" }));
  expect(dialogSearch()).toHaveValue("");
  expect(await lastBody()).toEqual({
    name: "Hammer Curls",
    catalog_id: "Hammer_Curls",
  });
});

it("opens the same-named exercise with a suggested match, saving nothing", async () => {
  const user = userEvent.setup();
  const router = mount("owner");
  await openAdd(user);
  await user.type(dialogSearch(), "jm press");
  expect(screen.queryByRole("button", { name: /^Create/ })).toBeNull();
  await user.click(
    await screen.findByRole("button", { name: /^Add from catalog JM Press/ }),
  );
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/exercises/7"),
  );
  expect(router.state.location.search).toEqual({ suggestedMatch: "JM_Press" });
  expect(fetchExercise).not.toHaveBeenCalled();
});

it("explains how to retry a signed-in offline save and allows Escape to cancel", async () => {
  const user = userEvent.setup();
  mount("owner");
  const trigger = await openAdd(user);
  act(() => onlineManager.setOnline(false));
  await user.type(dialogSearch(), "Zercher Squat");
  await user.click(screen.getByRole("button", { name: /^Create/ }));

  expect(await screen.findByText(/offline.*reconnect.*try again/i)).toHaveRole(
    "alert",
  );
  expect(dialogSearch()).toHaveValue("Zercher Squat");
  expect(dialogSearch()).not.toHaveAttribute("readonly");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await act(async () => onlineManager.setOnline(true));
  expect(fetchExercise).not.toHaveBeenCalled();
});

it("returns focus to Add Exercise when the dialog is cancelled", async () => {
  const user = userEvent.setup();
  mount();
  const trigger = await openAdd(user);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("saves once and does not pull the user back after they leave", async () => {
  const user = userEvent.setup();
  let finish = () => {};
  fetchExercise.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(Response.json({ id: 42 }, { status: 201 }));
    }),
  );
  const router = mount("owner");
  await openAdd(user);
  await user.type(dialogSearch(), "Zercher Squat");
  const create = screen.getByRole("button", { name: /^Create/ });
  await user.click(create);
  await screen.findByText("Adding…");
  await user.click(create);
  expect(fetchExercise).toHaveBeenCalledTimes(1);

  await act(() =>
    router.navigate({
      to: "/exercises/$exerciseId",
      params: { exerciseId: 7 },
    }),
  );
  await act(async () => {
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(router.state.location.pathname).toBe("/exercises/7");
});

it("keeps the name after a signed-in save fails so it can be retried", async () => {
  const user = userEvent.setup();
  fetchExercise
    .mockResolvedValueOnce(
      Response.json({ message: "Server unavailable" }, { status: 503 }),
    )
    .mockResolvedValueOnce(Response.json({ id: 42 }, { status: 201 }));
  const router = mount("owner");
  await openAdd(user);
  await user.type(dialogSearch(), "Zercher Squat");
  await user.click(screen.getByRole("button", { name: /^Create/ }));
  await screen.findByRole("alert");
  expect(dialogSearch()).toHaveValue("Zercher Squat");

  await user.click(screen.getByRole("button", { name: /^Create/ }));
  expect(await screen.findByText("Added Zercher Squat")).toBeVisible();
  expect(router.state.location.pathname).toBe("/exercises");
  expect(await lastBody()).toEqual({ name: "Zercher Squat" });
});

it("clears a muscle-only filter that would hide the saved catalog exercise", async () => {
  const user = userEvent.setup();
  fetchExercise.mockResolvedValueOnce(Response.json({ id: 42 }));
  mount("owner");
  const search = await screen.findByLabelText("Search your exercises");
  await user.type(search, "biceps");
  await openAdd(user);
  await user.click(
    await screen.findByRole("button", {
      name: /^Add from catalog Hammer Curls/,
    }),
  );
  expect(await screen.findByText("Added Hammer Curls")).toBeVisible();
  expect(search).toHaveValue("");
});

it("opens an existing exercise without saving", async () => {
  const user = userEvent.setup();
  const router = mount("owner");
  await openAdd(user);
  await user.click(
    await screen.findByRole("button", { name: /^Open your exercise JM press/ }),
  );
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/exercises/7"),
  );
  expect(fetchExercise).not.toHaveBeenCalled();
});
