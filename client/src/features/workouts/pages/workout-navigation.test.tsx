import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, Suspense } from "react";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { queryClient } from "@/lib/api/api";
import "../test/preload-workout-fields";
import {
  createWorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";
import { WorkoutDetailEditable } from "../components/workout-detail";
import { NewWorkoutPage } from "./new-workout-page";
import { EditWorkoutPage } from "./edit-workout-page";

vi.mock(import("@/client/sdk.gen"), async (importOriginal) => ({
  ...(await importOriginal()),
  getExerciseTargets: vi.fn().mockResolvedValue({ data: [] }),
}));

const workout = {
  date: "2026-10-08T12:00:00Z",
  exercises: [
    { name: "Pushups", sets: [{ reps: 10, setType: "working" as const }] },
  ],
};
const user = {
  id: "owner",
  displayName: "Owner",
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
};

afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});

it("keeps the workout details and existing draft when Repeat cannot save", async () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(workoutDraftStorage.save(workout, user.id)).toBe(true);
  const existingDraft = workoutDraftStorage.load(user.id);
  const root = createRootRoute();
  const layout = createRoute({
    getParentRoute: () => root,
    id: "_layout",
    beforeLoad: () => ({ user }),
  });
  const detail = createRoute({
    getParentRoute: () => layout,
    path: "/workouts/$workoutId/",
    component: () => (
      <WorkoutDetailEditable
        workoutId={1}
        recommendations={[]}
        workout={[
          {
            workout_id: 1,
            workout_date: workout.date,
            exercise_id: 1,
            exercise_name: "Squats",
            set_id: 1,
            reps: 5,
            set_type: "working",
            volume: 0,
          },
        ]}
      />
    ),
  });
  const editor = createRoute({
    getParentRoute: () => layout,
    path: "/workouts/new",
    component: () => <h1>New workout</h1>,
  });
  const url = "/workouts/1";
  const router = createRouter({
    routeTree: root.addChildren([layout.addChildren([detail, editor])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>,
  );
  const repeat = await screen.findByRole("button", { name: "Repeat" });
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Storage full", "QuotaExceededError");
  });
  const visitor = userEvent.setup();
  await visitor.click(repeat);

  expect(router.state.location.pathname).toBe(url);
  expect(
    await screen.findByText(
      "Could not store the workout draft on this device.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByText("Workout copied into a new draft"),
  ).not.toBeInTheDocument();
  expect(workoutDraftStorage.load(user.id)).toEqual(existingDraft);

  await visitor.click(repeat);
  expect(
    await screen.findByRole("heading", { name: "New workout" }),
  ).toBeVisible();
  expect(
    await screen.findByText("Workout copied into a new draft"),
  ).toBeVisible();
  expect(workoutDraftStorage.load(user.id)?.exercises[0]?.name).toBe("Squats");
});

it("asks before discarding workout edits, restores focus, and resets only on confirmation", async () => {
  const nativeConfirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const editor = userEvent.setup();
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/workouts/$workoutId/edit",
    component: () => (
      <EditWorkoutPage
        user={null}
        exercises={[]}
        workout={workout}
        workoutId={1}
        workoutsFocus={[]}
        search={{}}
      />
    ),
  });
  const url = "/workouts/1/edit";
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  await editor.click(
    await screen.findByRole("button", { name: "Delete Pushups" }),
  );
  const clear = screen.getByRole("button", { name: "Clear" });
  await editor.click(clear);
  const dialog = screen.getByRole("alertdialog", {
    name: "Discard workout edits?",
  });
  expect(nativeConfirm).not.toHaveBeenCalled();
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  expect(cancel).toHaveFocus();
  await editor.click(cancel);
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  await waitFor(() => expect(clear).toHaveFocus());
  expect(
    screen.queryByRole("button", { name: "Edit Pushups" }),
  ).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe(url);

  await editor.keyboard("{Enter}");
  await editor.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Discard edits",
    }),
  );
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(
    await screen.findByRole("button", { name: "Edit Pushups" }),
  ).toBeInTheDocument();
  expect(router.state.location.pathname).toBe(url);
});

it.each(["new", "edit"] as const)(
  "%s workout does not redirect an uncommitted suspended render",
  async (page) => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    let release = () => {};
    let ready = false;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    function Suspend() {
      if (!ready) throw pending;
      return null;
    }
    const root = createRootRoute();
    const path = page === "new" ? "/workouts/new" : "/workouts/$workoutId/edit";
    const route = createRoute({
      getParentRoute: () => root,
      path,
      validateSearch: (search: Record<string, unknown>) => ({
        exerciseIndex:
          typeof search.exerciseIndex === "number"
            ? search.exerciseIndex
            : undefined,
      }),
      component: () => {
        const search = route.useSearch();
        return (
          <Suspense fallback={<p>Loading pending workout</p>}>
            {page === "new" ? (
              <NewWorkoutPage
                user={user}
                exercises={[]}
                newWorkoutContext={{}}
                workoutsFocus={[]}
                search={search}
              />
            ) : (
              <EditWorkoutPage
                user={user}
                exercises={[]}
                workout={workout}
                workoutId={1}
                workoutsFocus={[]}
                search={search}
              />
            )}
            <Suspend />
          </Suspense>
        );
      },
    });
    const url = page === "new" ? "/workouts/new" : "/workouts/1/edit";
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history: createMemoryHistory({
        initialEntries: [`${url}?exerciseIndex=2`],
      }),
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await screen.findByText("Loading pending workout");
    expect(router.state.location.search).toEqual({ exerciseIndex: 2 });
    ready = true;
    await act(async () => {
      release();
    });
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  },
  60000,
);

it.each(["new", "edit"] as const)(
  "%s workout redirects invalid indices without losing the workout and retains valid exercise navigation",
  async (page) => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const entries = new Map<string, string>();
    const draftStorage = createWorkoutDraftStorage({
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => {
        entries.set(key, value);
      },
      removeItem: (key) => {
        entries.delete(key);
      },
    });
    draftStorage.save(workout, user.id);
    const root = createRootRoute();
    const path = page === "new" ? "/workouts/new" : "/workouts/$workoutId/edit";
    const route = createRoute({
      getParentRoute: () => root,
      path,
      validateSearch: (search: Record<string, unknown>) => ({
        exerciseIndex:
          typeof search.exerciseIndex === "number"
            ? search.exerciseIndex
            : undefined,
        newExercise: search.newExercise === true ? true : undefined,
      }),
      component: () => {
        const search = route.useSearch();
        return page === "new" ? (
          <NewWorkoutPage
            user={user}
            exercises={[]}
            newWorkoutContext={{}}
            workoutsFocus={[]}
            search={search}
            draftStorage={draftStorage}
          />
        ) : (
          <EditWorkoutPage
            user={user}
            exercises={[]}
            workout={workout}
            workoutId={1}
            workoutsFocus={[]}
            search={search}
          />
        );
      },
    });
    const url = page === "new" ? "/workouts/new" : "/workouts/1/edit";
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history: createMemoryHistory({
        initialEntries: [`${url}?exerciseIndex=2&newExercise=true`],
      }),
    });
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </StrictMode>,
    );
    await screen.findByRole("button", { name: /Edit Pushups/ });
    expect(router.state.location.pathname).toBe(url);
    expect(router.state.location.search).toEqual({});
    await router.navigate({
      to: path,
      params: { workoutId: 1 },
      search: { exerciseIndex: 0 },
    });
    await screen.findByText("Pushups", { selector: "h1" });
    expect(router.state.location.search).toMatchObject({ exerciseIndex: 0 });
    await router.navigate({
      to: path,
      params: { workoutId: 1 },
      search: { exerciseIndex: -1, newExercise: true },
    });
    await screen.findByRole("button", { name: /Edit Pushups/ });
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(
      /Cannot update a component.*while rendering/i,
    );
  },
  60000,
);
