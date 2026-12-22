import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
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
import { ExerciseList } from "./exercise-list";

const originalConfig = client.getConfig();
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
          exercises={getAllExercises()}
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
  client.setConfig({ fetch: fetchExercise });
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

it("adds a searched-for exercise offline in demo mode and opens it", async () => {
  const user = userEvent.setup();
  const router = mount();

  await user.type(
    await screen.findByLabelText("Search exercises"),
    " Zercher Squat ",
  );
  act(() => onlineManager.setOnline(false));
  await user.click(screen.getByRole("button", { name: "Add Exercise" }));
  expect(screen.getByLabelText("Exercise name")).toHaveValue("Zercher Squat");
  await user.click(screen.getByRole("button", { name: "Add" }));

  await screen.findByRole("heading", { name: "Zercher Squat" });
  const added = getAllExercises().find(({ name }) => name === "Zercher Squat");
  expect(added).toBeDefined();
  expect(router.state.location.pathname).toBe(`/exercises/${added?.id}`);
  expect(fetchExercise).not.toHaveBeenCalled();

  act(() => router.history.back());
  expect(
    await screen.findByRole("link", { name: "Zercher Squat" }),
  ).toBeVisible();
});

it("explains how to retry a signed-in offline save and allows Escape to cancel", async () => {
  const user = userEvent.setup();
  mount("owner");
  const trigger = await screen.findByRole("button", { name: "Add Exercise" });
  act(() => onlineManager.setOnline(false));
  await user.click(trigger);
  const name = screen.getByRole("textbox", { name: "Exercise name" });
  await user.type(name, "Zercher Squat{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /offline.*reconnect.*try again/i,
  );
  expect(name).toHaveValue("Zercher Squat");
  expect(name).not.toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Add" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await act(async () => onlineManager.setOnline(true));
  expect(fetchExercise).not.toHaveBeenCalled();
});

it("explains missing, duplicate and overlong names without saving", async () => {
  const user = userEvent.setup();
  mount("owner");
  const before = getAllExercises();
  const existing = before[0]?.name;
  if (!existing) throw new Error("Expected a seeded exercise");

  await user.click(await screen.findByRole("button", { name: "Add Exercise" }));
  const name = screen.getByLabelText("Exercise name");
  const add = screen.getByRole("button", { name: "Add" });
  await user.click(add);
  expect(name).toHaveAccessibleDescription("Exercise name is required");

  await user.type(name, existing.toUpperCase());
  expect(name).not.toHaveAccessibleDescription();
  await user.click(add);
  expect(screen.getByRole("alert")).toHaveTextContent(
    `You already have an exercise named '${existing}'`,
  );

  await user.clear(name);
  await user.click(name);
  await user.paste("x".repeat(257));
  await user.click(add);
  expect(name).toHaveAccessibleDescription(
    "Exercise name must be 256 characters or less.",
  );
  expect(fetchExercise).not.toHaveBeenCalled();
});

it("returns focus to Add Exercise when the dialog is cancelled", async () => {
  const user = userEvent.setup();
  mount();
  const trigger = await screen.findByRole("button", { name: "Add Exercise" });
  await user.click(trigger);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("does not pull the user back after they leave a pending save", async () => {
  const user = userEvent.setup();
  let finish = () => {};
  fetchExercise.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve(Response.json({ id: 42 }, { status: 201 }));
    }),
  );
  const router = mount("owner");
  await user.click(await screen.findByRole("button", { name: "Add Exercise" }));
  await user.type(
    screen.getByLabelText("Exercise name"),
    "Zercher Squat{Enter}",
  );
  await screen.findByRole("button", { name: "Adding..." });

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

  await user.click(await screen.findByRole("button", { name: "Add Exercise" }));
  await user.type(screen.getByLabelText("Exercise name"), "Zercher Squat");
  await user.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Exercise name")).toHaveValue("Zercher Squat");

  await user.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/exercises/42"),
  );
  const request = fetchExercise.mock.lastCall?.[0];
  expect(request).toBeInstanceOf(Request);
  if (!(request instanceof Request)) throw new Error("Expected a request");
  expect(request.headers.get("x-fittrack-dev-e2e-user")).toBe("owner");
  expect(await request.json()).toEqual({ name: "Zercher Squat" });
});
