import { QueryClientProvider } from "@tanstack/react-query";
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
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/client/client.gen";
import { queryClient } from "@/lib/api/api";
import { getExerciseCatalogQueryOptions } from "@/client/@tanstack/react-query.gen";
import { AddExerciseScreen } from "../components/form/add-exercise-screen";
import { EditWorkoutPage } from "./edit-workout-page";
import { NewWorkoutPage } from "./new-workout-page";
import { useNewWorkoutFormWorkflow } from "../hooks/use-new-workout-form-workflow";
import {
  createWorkoutDraftStorage,
  lunaWorkoutDraftStorage,
  type LunaWorkoutDraft,
} from "@/lib/local-storage";
import type { AIWorkoutDraft } from "@/features/chat/api/ai-chat";
import { toWorkoutFormDraft } from "@/features/chat/utils/ai-workout-draft";
import type { ApplicationUser } from "@/lib/application-user";
import { featureFlags } from "@/lib/feature-flags";
import { getRecentExerciseSetsQueryOptions } from "@/features/exercises/api/exercise-query-options";
import { recommendationApi } from "@/features/workouts/api/recommendations";

vi.mock("@/stack", () => ({
  stackClientApp: {
    getUser: async () => ({
      id: "owner",
      getAuthJson: async () => ({ accessToken: "owner" }),
    }),
  },
}));

const user: ApplicationUser = {
  id: "owner",
  displayName: "Owner",
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
};

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  queryClient.clear();
  createWorkoutDraftStorage(localStorage).clear(user.id);
  lunaWorkoutDraftStorage.clear(user.id);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function mount(
  path: "/workouts/$workoutId/edit" | "/workouts/new",
  component: () => React.JSX.Element,
) {
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path, component });
  const detail = createRoute({
    getParentRoute: () => root,
    path: "/workouts/$workoutId",
    component: () => <p>Saved workout</p>,
  });
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/chat",
    component: () => <p>Back in chat</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([route, detail, chat]),
    history: createMemoryHistory({
      initialEntries: [path === "/workouts/new" ? path : "/workouts/1/edit"],
    }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await router.load();
  return router;
}

it.each(["new", "edit"] as const)(
  "%s workout cards show only actual set metrics, not invented history",
  async (page) => {
    const workout = {
      date: "2026-10-08T12:00:00Z",
      exercises: [
        {
          name: "Pushups",
          sets: [{ reps: 10, weight: 20, setType: "working" as const }],
        },
        { name: "Squats", sets: [] },
      ],
    };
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
    const router = await mount(
      page === "new" ? "/workouts/new" : "/workouts/$workoutId/edit",
      () =>
        page === "new" ? (
          <NewWorkoutPage
            user={user}
            exercises={[]}
            newWorkoutContext={{ focusTemplates: [] }}
            workoutsFocus={[]}
            search={{}}
            draftStorage={draftStorage}
          />
        ) : (
          <EditWorkoutPage
            user={user}
            exercises={[]}
            workout={workout}
            workoutId={1}
            workoutsFocus={[]}
            search={{}}
          />
        ),
    );
    const metrics = await screen.findByRole(
      "button",
      {
        name: /Pushups: 1 sets, .*200.* volume/,
      },
      { timeout: 20000 },
    );
    // The former chart was an unlabeled seven-bar cluster with percentage heights.
    // Read the height property, not style text that also matches line-height.
    const fabricatedBars = Array.from(
      metrics.querySelectorAll<HTMLDivElement>("div[style]"),
    ).filter(
      (bar) =>
        bar.style.height.endsWith("%") &&
        bar.parentElement?.children.length === 7,
    );
    expect(fabricatedBars).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Edit order" }));
    expect(
      screen.getByRole("button", { name: "Reorder Pushups" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Squats" }));
    expect(
      screen.queryByRole("button", { name: "Edit Squats" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Pushups" }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ exerciseIndex: 0 }),
    );
  },
  60000,
);

it("keeps the pending reorder on Cancel but discards it and restores the saved date intent on confirmation", async () => {
  const editor = userEvent.setup();
  const original = {
    date: "2026-10-08T12:00:00Z",
    dateIntent: { kind: "instant" as const },
    exercises: [
      { name: "Pushups", sets: [{ reps: 10, setType: "working" as const }] },
      { name: "Squats", sets: [{ reps: 8, setType: "working" as const }] },
    ],
  };
  const update = vi.spyOn(client, "put").mockResolvedValue({ data: undefined });
  await mount("/workouts/$workoutId/edit", () => (
    <EditWorkoutPage
      user={user}
      exercises={[]}
      workout={original}
      workoutId={1}
      workoutsFocus={[]}
      search={{}}
    />
  ));

  await editor.click(
    await screen.findByText("October 8th, 2026", {}, { timeout: 20000 }),
  );
  await editor.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: /October 9th, 2026/,
    }),
  );
  await editor.click(screen.getByRole("button", { name: "Edit order" }));

  // jsdom has no layout; give the actual keyboard sensor two measurable cards.
  const handles = screen.getAllByRole("button", { name: /^Reorder / });
  for (const [index, handle] of handles.entries()) {
    const sortableCard = handle.closest('[data-slot="card"]')?.parentElement;
    if (!sortableCard) throw new Error("Expected a sortable exercise card");
    vi.spyOn(sortableCard, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, index * 120, 300, 100),
    );
  }
  screen.getByRole("button", { name: "Reorder Pushups" }).focus();
  await editor.keyboard(" ");
  await editor.keyboard("{ArrowDown}");
  await editor.keyboard(" ");
  const expectPendingOrder = () =>
    expect(screen.getAllByRole("button", { name: /^Reorder / })).toEqual([
      screen.getByRole("button", { name: "Reorder Squats" }),
      screen.getByRole("button", { name: "Reorder Pushups" }),
    ]);
  expectPendingOrder();

  const clear = screen.getByRole("button", { name: "Clear" });
  await editor.click(clear);
  await editor.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Cancel",
    }),
  );
  expectPendingOrder();
  expect(screen.getByText("October 9th, 2026")).toBeInTheDocument();

  await editor.click(clear);
  await editor.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Discard edits",
    }),
  );
  expect(
    await screen.findByRole("button", { name: "Edit order" }),
  ).toBeEnabled();
  expect(
    screen.getAllByRole("button", { name: /^Edit (Pushups|Squats)$/ }),
  ).toEqual([
    screen.getByRole("button", { name: "Edit Pushups" }),
    screen.getByRole("button", { name: "Edit Squats" }),
  ]);
  await editor.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved workout");
  expect(update.mock.calls[0]?.[0].body).toMatchObject(original);
}, 60000);

// A059 compares the two submit paths at the HTTP client boundary. Chat drafts
// carry the intended calendar day in the date prefix. Luna adds that intent;
// the rest of its payload, including recommendations, must match the manual save.
function parityWorkout(variant: number): AIWorkoutDraft {
  const exercises: AIWorkoutDraft["exercises"] = Array.from(
    { length: variant + 2 },
    (_, exercise) => ({
      name: `Parity exercise ${exercise + 1}`,
      ...(exercise % 2 === 0 && { catalog_id: `Catalog_${exercise + 1}` }),
      // The current workout request does not have an RPE field.
      sets: Array.from(
        { length: 2 + ((variant + exercise) % 3) },
        (_, set) => ({
          reps: 3 + variant + exercise * 2 + set,
          setType: set === 0 ? "warmup" : "working",
          ...(set > 0 && { weight: (variant + exercise + set - 1) * 2.5 }),
        }),
      ),
    }),
  );
  return {
    date: `2026-10-0${variant + 1}T12:00:00-04:00`,
    ...(variant > 0 && { notes: `Workout notes ${variant}\nRest 90 seconds` }),
    ...(variant !== 1 && { workoutFocus: "Full body" }),
    exercises,
    ...(variant !== 0 && {
      recommendations: exercises.slice(0, variant).map((exercise, index) => ({
        exerciseName: exercise.name,
        recommendation: {
          exerciseId: 70 + index,
          readiness: index % 2 ? "sluggish" : "normal",
          explanation: `Saved guidance ${index}`,
          policyVersion: "exercise-plan-v2",
          plan: {
            sets: 2 + variant,
            reps: 6 + index,
            weight: index ? 0 : null,
          },
        },
      })),
    }),
  };
}

const lunaLogUrl = "/ai/conversations/{id}/latest-workout-draft/log";

function stubParityTransport() {
  return vi.spyOn(client, "post").mockImplementation(async ({ url }) => {
    switch (url) {
      case "/ai/workout-draft/logged-weights":
        return { data: [] };
      case "/workouts":
        return { data: { message: "Saved" } };
      case lunaLogUrl:
        return { data: { already_logged: false } };
      default:
        throw new Error(`Unexpected POST ${url}`);
    }
  });
}

async function openParityWorkout(
  workout: AIWorkoutDraft,
  source: "manual" | "luna",
) {
  const draftStorage = createWorkoutDraftStorage(localStorage);
  let lunaEditor: { userId: string; draft: LunaWorkoutDraft } | undefined;
  if (source === "luna") {
    const imported = toWorkoutFormDraft(workout);
    if (!imported) throw new Error("Expected an editable fixture");
    expect(
      lunaWorkoutDraftStorage.save(user.id, {
        conversationId: 41,
        sourceRunId: 23,
        workout: imported,
      }),
    ).toBe(true);
    const draft = lunaWorkoutDraftStorage.load(user.id);
    if (!draft) throw new Error("Expected to reload the Luna draft");
    lunaEditor = { userId: user.id, draft };
  } else {
    draftStorage.save(workout, user.id);
  }
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{ focusTemplates: [] }}
      workoutsFocus={[]}
      search={{}}
      draftStorage={draftStorage}
      lunaEditor={lunaEditor}
    />
  ));
}

it.each([0, 1, 2, 3])(
  "A059: direct save and untouched Luna import submit the same workout (variant %i)",
  async (variant) => {
    const post = stubParityTransport();
    const workout = parityWorkout(variant);
    await openParityWorkout(workout, "manual");
    const save = await screen.findByRole("button", { name: "Save" });
    await act(async () => fireEvent.click(save));
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ url: "/workouts", body: workout }),
    );
    const direct = post.mock.calls.find(
      ([request]) => request.url === "/workouts",
    )?.[0].body;
    expect(direct).not.toHaveProperty("dateIntent");
    cleanup();
    await openParityWorkout(workout, "luna");
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          url: lunaLogUrl,
          path: { id: 41 },
          body: {
            sourceRunId: 23,
            workout: {
              ...workout,
              dateIntent: { kind: "calendar", date: workout.date.slice(0, 10) },
            },
          },
        }),
      ),
    );
  },
);

it.each(["edited", "exact undo"] as const)(
  "A059: Luna submits the correct snapshot after %s",
  async (scenario) => {
    const post = stubParityTransport();
    const workout = parityWorkout(3);
    await openParityWorkout(workout, "luna");
    fireEvent.click(await screen.findByRole("button", { name: "Notes" }));
    const dialog = await screen.findByRole("dialog", { name: "Notes" });
    const notes = within(dialog).getByRole("textbox", { name: "Notes" });
    const edit = "Rest 120 seconds";
    fireEvent.change(notes, { target: { value: edit } });
    expect(
      await screen.findByText(
        /original recommendation context will not be saved/i,
      ),
    ).toBeInTheDocument();
    if (scenario === "exact undo") {
      fireEvent.change(notes, { target: { value: workout.notes } });
    }
    fireEvent.click(within(dialog).getByText("Close", { selector: "button" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const expected =
      scenario === "exact undo"
        ? workout
        : {
            ...workout,
            notes: edit,
            recommendations: undefined,
          };
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          url: lunaLogUrl,
          body: {
            sourceRunId: 23,
            workout: {
              ...expected,
              dateIntent: { kind: "calendar", date: workout.date.slice(0, 10) },
            },
          },
        }),
      ),
    );
  },
);

it("previews logged weights in workout order and only copies matching blanks on request", async () => {
  const history = [
    {
      exerciseId: 12,
      name: "Dumbbell Bench Press",
      catalogId: "Dumbbell_Bench_Press",
      reps: 10,
      setType: "working",
      weight: 35,
      workoutDate: "2026-10-07T12:00:00Z",
    },
    {
      exerciseId: 11,
      name: "Barbell Curl",
      catalogId: "Barbell_Curl",
      reps: 8,
      setType: "working",
      weight: 45,
      workoutDate: "2026-10-05T12:00:00Z",
    },
  ];
  const post = vi
    .spyOn(client, "post")
    .mockResolvedValueOnce({ data: history });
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
  const imported = toWorkoutFormDraft({
    date: "2026-10-08T12:00:00Z",
    exercises: [
      {
        name: "Barbell Curl",
        sets: [
          { reps: 8, setType: "working" },
          { reps: 8, setType: "warmup" },
          { reps: 8, setType: "working", weight: 0 },
          { reps: 8, setType: "working", weight: 55 },
        ],
      },
      {
        name: "Dumbbell Bench Press",
        sets: [{ reps: 10, setType: "working" }],
      },
    ],
    recommendations: [
      {
        exerciseName: "Barbell Curl",
        recommendation: {
          exerciseId: 11,
          readiness: "normal",
          explanation: "Keep the effort easy",
          policyVersion: "exercise-plan-v2",
        },
      },
    ],
  });
  if (!imported) throw new Error("Expected an editable fixture");
  storage.save(imported, user.id);
  const router = await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{ focusTemplates: [] }}
      workoutsFocus={[]}
      search={{}}
      draftStorage={storage}
    />
  ));
  const readWeights = () =>
    storage.load(user.id)?.exercises.map((e) => e.sets.map((s) => s.weight));
  const panel = await screen.findByRole("region", {
    name: "Last logged weights",
  });
  const items = within(panel).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent("Barbell Curl");
  expect(items[1]).toHaveTextContent("Dumbbell Bench Press");
  expect(readWeights()).toEqual([[undefined, undefined, 0, 55], [undefined]]);
  fireEvent.click(
    within(panel).getByRole("button", { name: "Use these logged weights" }),
  );
  await waitFor(() =>
    expect(readWeights()).toEqual([[45, undefined, 0, 55], [35]]),
  );
  fireEvent.click(within(panel).getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(readWeights()).toEqual([[undefined, undefined, 0, 55], [undefined]]),
  );

  // Reopen while the old response is still in the query cache.
  await act(() =>
    router.navigate({ to: "/workouts/$workoutId", params: { workoutId: 1 } }),
  );
  let finishRefresh: () => void = () => {};
  post.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRefresh = () => resolve({ data: [{ ...history[1], weight: 60 }] });
    }),
  );
  await act(() => router.navigate({ to: "/workouts/new" }));
  expect(
    screen.queryByRole("region", { name: "Last logged weights" }),
  ).not.toBeInTheDocument();
  await act(async () => finishRefresh());
  expect(await screen.findByText("60 lb")).toBeInTheDocument();
  expect(screen.queryByText("45 lb")).not.toBeInTheDocument();
  expect(readWeights()).toEqual([[undefined, undefined, 0, 55], [undefined]]);
  expect(
    screen.getByText(/original recommendation context will be saved/i),
  ).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "Use these logged weights" }),
  );
  expect(
    screen.getByText(/original recommendation context will not be saved/i),
  ).toBeInTheDocument();
  post.mockResolvedValueOnce({ data: { message: "Saved" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: "/workouts" }),
    ),
  );
  const body = post.mock.lastCall?.[0].body;
  expect(body).toMatchObject({
    date: "2026-10-08T12:00:00Z",
    exercises: [
      {
        name: "Barbell Curl",
        sets: [
          { reps: 8, setType: "working", weight: 60 },
          { reps: 8, setType: "warmup" },
          { reps: 8, setType: "working", weight: 0 },
          { reps: 8, setType: "working", weight: 55 },
        ],
      },
      {
        name: "Dumbbell Bench Press",
        sets: [{ reps: 10, setType: "working" }],
      },
    ],
  });
  expect(body).not.toHaveProperty("recommendations", expect.anything());
}, 60000);

it("explains imported context eligibility and restores it when an edit is undone", async () => {
  vi.spyOn(client, "post").mockResolvedValue({ data: [] });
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
  const imported = toWorkoutFormDraft({
    date: "2026-10-08T12:00:00Z",
    notes: "Original",
    exercises: [{ name: "Pushups", sets: [{ reps: 10, setType: "working" }] }],
    recommendations: [
      {
        exerciseName: "Pushups",
        recommendation: {
          exerciseId: 1,
          readiness: "normal",
          explanation: "Context",
          policyVersion: "exercise-plan-v2",
        },
      },
    ],
  });
  if (!imported) throw new Error("Expected an editable fixture");
  storage.save(imported, user.id);
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{ focusTemplates: [] }}
      workoutsFocus={[]}
      search={{}}
      draftStorage={storage}
    />
  ));
  expect(
    await screen.findByText(/original recommendation context will be saved/i),
  ).toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: "Notes" }, { timeout: 20000 }),
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Changed" },
  });
  expect(
    await screen.findByText(
      /original recommendation context will not be saved/i,
    ),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Original" },
  });
  expect(
    await screen.findByText(/original recommendation context will be saved/i),
  ).toBeInTheDocument();
}, 60000);

it("offers live set suggestions when the imported chat has no historical snapshot", async () => {
  const priorFlag = featureFlags.trainingGuidance;
  featureFlags.trainingGuidance = true;
  const entries = new Map<string, string>();
  try {
    const storage = createWorkoutDraftStorage({
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => {
        entries.set(key, value);
      },
      removeItem: (key) => {
        entries.delete(key);
      },
    });
    const imported = toWorkoutFormDraft({
      date: "2026-10-08T12:00:00Z",
      notes: "\uFEFFOriginal\uFEFF",
      exercises: [
        { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
      ],
    });
    if (!imported) throw new Error("Expected an editable fixture");
    storage.save(imported, user.id);
    queryClient.setQueryData(
      getRecentExerciseSetsQueryOptions(user, 17).queryKey,
      [],
    );
    vi.spyOn(recommendationApi, "get").mockResolvedValue({
      ok: true,
      value: {
        exerciseId: 17,
        readiness: "normal",
        explanation: "Today's guidance",
        policyVersion: "exercise-plan-v2",
        plan: { sets: 3, reps: 7, weight: null },
      },
    });
    await mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[{ id: 17, name: "Pushups" }]}
        newWorkoutContext={{ focusTemplates: [] }}
        workoutsFocus={[]}
        search={{ exerciseIndex: 0 }}
        draftStorage={storage}
      />
    ));
    expect(await screen.findByText(/3 × 7/)).toBeInTheDocument();
    expect(
      screen.queryByText(
        /this imported draft has original recommendation context/i,
      ),
    ).not.toBeInTheDocument();
  } finally {
    featureFlags.trainingGuidance = priorFlag;
    entries.clear();
  }
}, 60000);

it("submits explicit empty notes and focus from the edit form", async () => {
  await Promise.all([
    import("@/components/form/notes-textarea"),
    import("@/components/form/date-picker"),
    import("@/features/workouts/components/form/workout-focus-combobox"),
  ]);
  const update = vi.spyOn(client, "put").mockResolvedValue({ data: undefined });
  await mount("/workouts/$workoutId/edit", () => (
    <EditWorkoutPage
      user={user}
      exercises={[]}
      workoutId={1}
      workoutsFocus={[]}
      search={{}}
      workout={{
        date: "2026-10-08T12:00:00Z",
        dateIntent: { kind: "calendar", date: "2026-10-08" },
        notes: "Old notes",
        workoutFocus: "Upper",
        exercises: [
          { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
        ],
      }}
    />
  ));
  fireEvent.click(
    await screen.findByRole("button", { name: "Notes" }, { timeout: 20000 }),
  );
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
  fireEvent.click(
    within(screen.getByRole("dialog")).getByText("Close", {
      selector: "button",
    }),
  );
  fireEvent.click(
    within(screen.getByLabelText("Workout Focus")).getByRole("button"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0]?.[0].body).toMatchObject({
    dateIntent: { kind: "calendar", date: "2026-10-08" },
    notes: "",
    workoutFocus: "",
  });
}, 60000);

it.each([
  ["calendar", { dateIntent: { kind: "calendar", date: "2026-10-08" } }],
  ["legacy omission", {}],
  ["explicit null", { dateIntent: null }],
] as const)(
  "restores %s without changing the original timestamp after date undo",
  async (_label, original) => {
    await import("@/components/form/date-picker");
    const update = vi
      .spyOn(client, "put")
      .mockResolvedValue({ data: undefined });
    await mount("/workouts/$workoutId/edit", () => (
      <EditWorkoutPage
        user={user}
        exercises={[]}
        workoutId={1}
        workoutsFocus={[]}
        search={{}}
        workout={{
          date: "2026-10-08T12:00:00Z",
          ...original,
          exercises: [
            { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
          ],
        }}
      />
    ));
    fireEvent.click(await screen.findByText(/October 8th, 2026/));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByText("8", {
        selector: "button",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(await screen.findByText(/October 8th, 2026/));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByText("9", {
        selector: "button",
      }),
    );
    fireEvent.click(await screen.findByText(/October 9th, 2026/));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByText("8", {
        selector: "button",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const body = JSON.parse(JSON.stringify(update.mock.calls[0]?.[0].body));
    expect(body).toMatchObject({ date: "2026-10-08T12:00:00Z", ...original });
    if (!("dateIntent" in original))
      expect(body).not.toHaveProperty("dateIntent");
  },
  60000,
);

it.each([
  {
    choice: "clicked today",
    pick: true,
    date: "2026-11-22T08:00:00.000Z",
    dateIntent: { kind: "calendar", date: "2026-11-22" },
  },
  {
    choice: "untouched draft",
    pick: false,
    date: "2026-11-23T05:00:00.000Z",
    dateIntent: { kind: "instant" },
  },
])(
  "saves the correct intent for a fresh draft: $choice",
  async ({ pick, date, dateIntent }) => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-23T05:00:00Z"));
    const outbound: string[] = [];
    const config = client.getConfig();
    client.setConfig({
      baseUrl: "http://localhost/api",
      fetch: async (input) => {
        if (
          !(input instanceof Request) ||
          input.method !== "POST" ||
          new URL(input.url).pathname !== "/api/workouts"
        ) {
          throw new Error("Expected only the synthetic workout POST");
        }
        outbound.push(await input.text());
        return Response.json({ success: true });
      },
    });
    const draftStorage = createWorkoutDraftStorage(localStorage);
    draftStorage.clear(user.id);
    function Form() {
      const { form } = useNewWorkoutFormWorkflow({
        user,
        exercises: [],
        newWorkoutContext: { focusTemplates: [] },
        draftStorage,
      });
      return (
        <>
          <form.AppField name="date">
            {(field) => <field.DatePicker />}
          </form.AppField>
          <button
            onClick={() => {
              form.setFieldValue("exercises", [
                { name: "Pushups", sets: [{ reps: 5, setType: "working" }] },
              ]);
              void form.handleSubmit();
            }}
          >
            Save workout
          </button>
        </>
      );
    }
    try {
      await mount("/workouts/new", Form);
      const visibleDay = await screen.findByText("November 22nd, 2026");
      if (pick) {
        fireEvent.click(visibleDay);
        const day = within(await screen.findByRole("dialog")).getByRole(
          "button",
          {
            name: /Sunday, November 22nd, 2026/,
          },
        );
        expect(day.closest("td")).toHaveAttribute("aria-selected", "true");
        fireEvent.click(day);
        expect(draftStorage.load(user.id)?.dateIntent).toEqual(dateIntent);
        cleanup();
        await mount("/workouts/new", Form);
        await screen.findByText("November 22nd, 2026");
      }
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByText("November 22nd, 2026")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Save workout" }));
      await waitFor(() => expect(outbound).toHaveLength(1));
      expect(JSON.parse(outbound[0] ?? "{}")).toMatchObject({
        date,
        dateIntent,
      });
    } finally {
      client.setConfig(config);
      vi.unstubAllEnvs();
    }
  },
  60000,
);

it.each([true, false])(
  "reloads a picked Luna date and saves it or undoes to the imported baseline (undo: %s)",
  async (undo) => {
    const original = {
      date: "2026-10-08T13:47:00Z",
      exercises: [
        { name: "Pushups", sets: [{ reps: 8, setType: "working" as const }] },
      ],
      recommendations: [
        {
          exerciseName: "Pushups",
          recommendation: {
            exerciseId: 1,
            readiness: "normal" as const,
            explanation: "Context",
            policyVersion: "exercise-plan-v2",
          },
        },
      ],
    };
    const workout = toWorkoutFormDraft(original);
    if (!workout) throw new Error("Expected editable workout");
    lunaWorkoutDraftStorage.save(user.id, {
      conversationId: 3,
      sourceRunId: 4,
      workout,
    });
    const post = vi.spyOn(client, "post").mockResolvedValue({ data: [] });
    const load = () =>
      mount("/workouts/new", () => {
        const draft = lunaWorkoutDraftStorage.load(user.id);
        if (!draft) throw new Error("Missing Luna draft");
        return (
          <NewWorkoutPage
            user={user}
            exercises={[]}
            newWorkoutContext={{ focusTemplates: [] }}
            workoutsFocus={[]}
            search={{}}
            lunaEditor={{ userId: user.id, draft }}
          />
        );
      });
    await load();
    fireEvent.click(await screen.findByText("October 8th, 2026"));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: /October 9th, 2026/,
      }),
    );
    expect(lunaWorkoutDraftStorage.load(user.id)?.workout.dateIntent).toEqual({
      kind: "calendar",
      date: "2026-10-09",
    });
    cleanup();
    await load();
    const picked = await screen.findByText("October 9th, 2026");
    if (undo) {
      fireEvent.click(picked);
      fireEvent.click(
        within(await screen.findByRole("dialog")).getByRole("button", {
          name: /October 8th, 2026/,
        }),
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            workout: expect.objectContaining(
              undo
                ? {
                    date: original.date,
                    recommendations: original.recommendations,
                  }
                : { dateIntent: { kind: "calendar", date: "2026-10-09" } },
            ),
          }),
        }),
      ),
    );
  },
  60000,
);

it("keeps a saved calendar day selectable when the browser zone skipped it", async () => {
  vi.stubEnv("TZ", "Pacific/Apia");
  try {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(
      "Pacific/Apia",
    );
    await mount("/workouts/$workoutId/edit", () => (
      <EditWorkoutPage
        user={user}
        exercises={[]}
        workoutId={1}
        workoutsFocus={[]}
        search={{}}
        workout={{
          date: "2011-12-30T10:00:00Z",
          dateIntent: { kind: "calendar", date: "2011-12-30" },
          exercises: [
            { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
          ],
        }}
      />
    ));
    fireEvent.click(await screen.findByText("December 30th, 2011"));
    const day = within(await screen.findByRole("dialog")).getByRole("button", {
      name: /Friday, December 30th, 2011/,
    });
    expect(day.closest("td")).toHaveAttribute("aria-selected", "true");
  } finally {
    vi.unstubAllEnvs();
  }
}, 60000);

it("saves a catalog exercise selected before a draft reload", async () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  };
  queryClient.setQueryData(getExerciseCatalogQueryOptions().queryKey, [
    {
      id: "Pushups",
      name: "Pushups",
      equipment: "Body only",
      primaryMuscles: ["Chest"],
      secondaryMuscles: [],
    },
  ]);
  const saved = vi
    .spyOn(client, "post")
    .mockResolvedValue({ data: { message: "Saved" } });
  function Form() {
    const [adding, setAdding] = useState(true);
    const workflow = useNewWorkoutFormWorkflow({
      user,
      exercises: [],
      newWorkoutContext: { focusTemplates: [] },
      draftStorage: createWorkoutDraftStorage(storage),
    });
    return adding ? (
      <AddExerciseScreen
        form={workflow.form}
        exercises={[]}
        onBack={() => setAdding(false)}
        onAddExercise={() => setAdding(false)}
      />
    ) : (
      <>
        <workflow.form.AppField
          name="exercises[0].sets"
          children={(field) => (
            <button
              onClick={() =>
                field.handleChange([{ reps: 10, setType: "working" }])
              }
            >
              Log set
            </button>
          )}
        />
        <button onClick={() => workflow.form.handleSubmit()}>
          Save workout
        </button>
      </>
    );
  }
  const router = await mount("/workouts/new", Form);
  fireEvent.click(
    await screen.findByRole("button", { name: "Browse catalog" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Pushups" }));
  const draftStorage = createWorkoutDraftStorage(storage);
  expect(draftStorage.load(user.id)?.exercises).toMatchObject([
    { catalog_id: "Pushups", sets: [] },
  ]);
  fireEvent.click(await screen.findByRole("button", { name: "Log set" }));
  expect(draftStorage.load(user.id)?.exercises[0]?.sets).toEqual([
    { reps: 10, setType: "working" },
  ]);
  // Leaving and re-entering remounts the real workflow and deserializes storage.
  await act(async () => {
    await router.navigate({
      to: "/workouts/$workoutId",
      params: { workoutId: 1 },
    });
  });
  await act(async () => {
    await router.navigate({ to: "/workouts/new" });
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Back to workout" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Save workout" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(saved.mock.calls[0]?.[0].body).toMatchObject({
    exercises: [
      {
        name: "Pushups",
        catalog_id: "Pushups",
        sets: [{ reps: 10, setType: "working" }],
      },
    ],
  });
}, 60000);

it("keeps a selected date across rerenders and starts fresh drafts on clear and save after rollover", async () => {
  vi.spyOn(client, "post").mockResolvedValue({ data: { message: "Saved" } });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-08T23:59:00Z"));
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
  function Form() {
    const workflow = useNewWorkoutFormWorkflow({
      user,
      exercises: [],
      newWorkoutContext: { focusTemplates: [] },
      draftStorage,
    });
    return (
      <>
        <workflow.form.Subscribe selector={(state) => state.values.date}>
          {(date) => <output>{date}</output>}
        </workflow.form.Subscribe>
        <button
          onClick={() =>
            workflow.form.setFieldValue("date", "2026-10-01T12:00:00Z")
          }
        >
          Select date
        </button>
        <button onClick={() => workflow.setIsClearDialogOpen(true)}>
          Rerender
        </button>
        <button onClick={workflow.clearForm}>Clear draft</button>
        <button
          onClick={() => {
            workflow.form.setFieldValue("exercises", [
              { name: "Pushups", sets: [{ reps: 10, setType: "working" }] },
            ]);
            void workflow.form.handleSubmit();
          }}
        >
          Save workout
        </button>
      </>
    );
  }
  await mount("/workouts/new", Form);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "2026-10-08T23:59:00.000Z",
  );
  fireEvent.click(screen.getByRole("button", { name: "Select date" }));
  vi.setSystemTime(new Date("2026-10-09T00:01:00Z"));
  fireEvent.click(screen.getByRole("button", { name: "Rerender" }));
  expect(screen.getByRole("status")).toHaveTextContent("2026-10-01T12:00:00Z");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Clear draft" }));
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "2026-10-09T00:01:00.000Z",
  );
  vi.setSystemTime(new Date("2026-10-10T00:01:00Z"));
  fireEvent.click(screen.getByRole("button", { name: "Save workout" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "2026-10-10T00:01:00.000Z",
    ),
  );
});
