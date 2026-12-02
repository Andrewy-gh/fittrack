import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getWorkoutListQueryOptions } from "../api/workout-query-options";
import { WorkoutsPage } from "./workouts-page";
import { newWorkoutSearchValidator } from "@/lib/route-search-validation";
import {
  lunaWorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";

vi.mock("@/stack", () => ({ stackClientApp: null }));

const user = {
  id: "draft-owner",
  displayName: "Draft Owner",
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
};
const workout = { date: "2026-10-08T12:00:00Z", exercises: [] };
const lunaDraft = { conversationId: 12, sourceRunId: 34, workout };

async function mountList() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  queryClient.setQueryData(getWorkoutListQueryOptions(user).queryKey, []);
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: "/workouts/",
    validateSearch: (search: Record<string, unknown>) => ({
      page: typeof search.page === "number" ? search.page : undefined,
    }),
    component: () => (
      <WorkoutsPage
        user={user}
        search={list.useSearch()}
      />
    ),
  });
  const editor = createRoute({
    getParentRoute: () => root,
    path: "/workouts/new",
    validateSearch: newWorkoutSearchValidator,
  });
  const router = createRouter({
    routeTree: root.addChildren([list, editor]),
    history: createMemoryHistory({ initialEntries: ["/workouts"] }),
  });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Workouts" });
  return router;
}

afterEach(() => {
  cleanup();
  workoutDraftStorage.clear(user.id);
  lunaWorkoutDraftStorage.clear(user.id);
  vi.restoreAllMocks();
});

it("parses each stored draft only when its bytes change, including cross-tab changes", async () => {
  workoutDraftStorage.save(workout, user.id);
  lunaWorkoutDraftStorage.save(user.id, lunaDraft);
  const parse = vi.spyOn(JSON, "parse");
  const parseCount = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return parse.mock.calls.filter(([text]) => text === raw).length;
  };
  const router = await mountList();
  expect(screen.getByRole("link", { name: "In Progress" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Resume Luna workout draft" }),
  ).toHaveAttribute("href", expect.stringContaining("12%3A34"));
  for (const page of [2, 3]) {
    await act(async () => {
      await router.navigate({ to: "/workouts", search: { page } });
    });
  }
  expect({ manual: parseCount(workout), luna: parseCount(lunaDraft) }).toEqual({
    manual: 1,
    luna: 1,
  });

  const replacement = { ...lunaDraft, sourceRunId: 35 };
  const key = `luna-workout-form-data-${user.id}`;
  const newValue = JSON.stringify(replacement);
  act(() => {
    localStorage.setItem(key, newValue);
    // jsdom does not have a second tab; deliver the receiving tab's event.
    window.dispatchEvent(
      new StorageEvent("storage", { key, newValue, storageArea: localStorage }),
    );
  });
  expect(
    screen.getByRole("link", { name: "Resume Luna workout draft" }),
  ).toHaveAttribute("href", expect.stringContaining("12%3A35"));
  expect({
    manual: parseCount(workout),
    replacement: parseCount(replacement),
  }).toEqual({ manual: 1, replacement: 1 });
});

it("updates the mounted list for same-tab saves and clears without rewriting identical drafts", async () => {
  await mountList();
  const write = vi.spyOn(Storage.prototype, "setItem");
  act(() => {
    for (let i = 0; i < 3; i++) {
      workoutDraftStorage.save(workout, user.id);
      expect(lunaWorkoutDraftStorage.save(user.id, lunaDraft)).toBe(true);
    }
  });
  const writeCount = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return write.mock.calls.filter(([, value]) => value === raw).length;
  };
  expect({ manual: writeCount(workout), luna: writeCount(lunaDraft) }).toEqual({
    manual: 1,
    luna: 1,
  });
  expect(screen.getByRole("link", { name: "In Progress" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Resume Luna workout draft" }),
  ).toBeVisible();

  act(() => {
    workoutDraftStorage.clear(user.id);
    lunaWorkoutDraftStorage.clear(user.id);
  });
  expect(screen.getByRole("link", { name: "New Workout" })).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Resume Luna workout draft" }),
  ).not.toBeInTheDocument();
});
