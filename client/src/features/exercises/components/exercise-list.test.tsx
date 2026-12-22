import { QueryClientProvider } from "@tanstack/react-query";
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
import * as sdk from "@/client/sdk.gen";
import { queryClient } from "@/lib/api/api";
import {
  clearDemoData,
  getAllExercises,
  initializeDemoData,
} from "@/lib/demo-data/storage";
import { ExerciseList } from "./exercise-list";

vi.mock(import("@/client/sdk.gen"), async (importOriginal) => ({
  ...(await importOriginal()),
  postExercises: vi.fn(),
}));

function mount(userId?: string) {
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: "/exercises",
    component: () => (
      <ExerciseList
        exercises={getAllExercises()}
        userId={userId}
      />
    ),
  });
  const detail = createRoute({
    getParentRoute: () => root,
    path: "/exercises/$exerciseId",
    component: () => <h1>Exercise page</h1>,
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

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  initializeDemoData();
});
afterEach(() => {
  clearDemoData();
  queryClient.clear();
  vi.mocked(sdk.postExercises).mockReset();
});

it("adds a searched-for exercise in demo mode and opens it", async () => {
  const user = userEvent.setup();
  const router = mount();

  await user.type(
    await screen.findByLabelText("Search exercises"),
    " Zercher Squat ",
  );
  await user.click(screen.getByRole("button", { name: "Add Exercise" }));
  expect(screen.getByLabelText("Exercise name")).toHaveValue("Zercher Squat");
  await user.click(screen.getByRole("button", { name: "Add" }));

  await screen.findByRole("heading", { name: "Exercise page" });
  const added = getAllExercises().find(({ name }) => name === "Zercher Squat");
  expect(added).toBeDefined();
  expect(router.state.location.pathname).toBe(`/exercises/${added?.id}`);
  expect(sdk.postExercises).not.toHaveBeenCalled();
});

it("explains missing, duplicate and overlong names without saving", async () => {
  const user = userEvent.setup();
  mount("owner");
  const before = getAllExercises();
  const existing = before[0].name;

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
  expect(sdk.postExercises).not.toHaveBeenCalled();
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
  vi.mocked(sdk.postExercises).mockReturnValueOnce(
    new Promise((resolve) => {
      // SAFETY: the dialog reads only the new ID from this response.
      finish = () => resolve({ data: { id: 42 } } as never);
    }) as never,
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
  const post = vi
    .mocked(sdk.postExercises)
    .mockRejectedValueOnce(new Error("Server unavailable"))
    // SAFETY: the dialog reads only the new ID from this response.
    .mockResolvedValueOnce({ data: { id: 42 } } as never);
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
  expect(post).toHaveBeenLastCalledWith(
    expect.objectContaining({
      body: { name: "Zercher Squat" },
      headers: { "x-fittrack-expected-user": "owner" },
    }),
  );
});
