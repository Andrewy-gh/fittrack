import { requireEntry } from "@/test/require-entry";
import { createInMemoryWorkoutDraftStorage } from "../test/in-memory-workout-draft-storage";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import {
  beginExerciseGoalEdit,
  saveExerciseGoalEdit,
} from "@/features/exercises/utils/exercise-goals";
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
import { getWorkoutListQueryOptions } from "../api/workout-query-options";
import { queryClient } from "@/lib/api/api";
import { getExerciseCatalogQueryOptions } from "@/client/@tanstack/react-query.gen";
import { AddExerciseScreen } from "../components/form/add-exercise-screen";
import { WorkoutDetailSummaryCards } from "../components/workout-detail-summary-cards";
import { SetHistory } from "../components/set-history";
import { EditWorkoutPage } from "./edit-workout-page";
import { NewWorkoutPage } from "./new-workout-page";
import { useNewWorkoutFormWorkflow } from "../hooks/use-new-workout-form-workflow";
import {
  assistantCopyStorage,
  startWorkoutDraft,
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

import "../test/preload-workout-fields";

const readTargets = vi.hoisted(() => vi.fn().mockResolvedValue({ data: [] }));
vi.mock(import("@/client/sdk.gen"), async (importOriginal) => ({
  ...(await importOriginal()),
  getExerciseTargets: readTargets,
}));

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

it("keeps the workout open without a stale goal while account refresh is paused", async () => {
  const scope = { kind: "account", id: user.id } as const;
  const lookup = { exerciseId: 17, exerciseName: "Pushups" };
  const edit = beginExerciseGoalEdit(scope, lookup, "lb");
  if (!edit) throw new Error("Missing device goal editor");
  expect(
    saveExerciseGoalEdit(scope, lookup, edit, {
      weight: "85",
      reps: "",
      frequency: "",
    }),
  ).toBe("ok");
  const draftStorage = createWorkoutDraftStorage(localStorage);
  draftStorage.save(
    {
      date: "2026-10-08T12:00:00Z",
      exercises: [
        {
          name: "Pushups",
          sets: [{ reps: 10, weight: 20, setType: "working" }],
        },
      ],
    },
    user.id,
  );
  const key = ["exercise-targets", user.id];
  queryClient.setQueryData(key, []);
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  try {
    await mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[{ id: 17, name: "Pushups" }]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        search={{}}
        draftStorage={draftStorage}
      />
    ));
    const card = await screen.findByRole(
      "button",
      {
        name: /Pushups: 1 sets, .*200.* volume/,
      },
      { timeout: 20000 },
    );
    expect(queryClient.getQueryState(key)?.fetchStatus).toBe("paused");
    expect(screen.queryByText("Goal: 85 lb")).toBeNull();
    readTargets.mockResolvedValueOnce({
      data: [{ exerciseId: 17, weight: 105, unit: "lb", version: 1 }],
    });
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByText("Goal: 105 lb")).toBeInTheDocument();
    expect(screen.queryByText("Goal: 85 lb")).toBeNull();
    expect(card).toBeInTheDocument();
  } finally {
    onlineManager.setOnline(wasOnline);
  }
}, 60000);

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
    const draftStorage = createInMemoryWorkoutDraftStorage();
    draftStorage.save(workout, user.id);
    const router = await mount(
      page === "new" ? "/workouts/new" : "/workouts/$workoutId/edit",
      () =>
        page === "new" ? (
          <NewWorkoutPage
            user={user}
            exercises={[]}
            newWorkoutContext={{}}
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
      newWorkoutContext={{}}
      workoutsFocus={[]}
      search={{}}
      draftStorage={draftStorage}
      lunaEditor={lunaEditor}
    />
  ));
}

it.each([0, 3])(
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
    fireEvent.click(await screen.findByRole("button", { name: /^Notes / }));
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
  const storage = createInMemoryWorkoutDraftStorage();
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
      newWorkoutContext={{}}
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

it("offers live set suggestions when the imported chat has no historical snapshot", async () => {
  const priorFlag = featureFlags.trainingGuidance;
  featureFlags.trainingGuidance = true;
  const entries = new Map<string, string>();
  try {
    const storage = createInMemoryWorkoutDraftStorage(entries);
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
        newWorkoutContext={{}}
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
    await screen.findByRole(
      "button",
      { name: "Notes Old notes" },
      { timeout: 20000 },
    ),
  );
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
  fireEvent.click(
    within(screen.getByRole("dialog")).getByText("Close", {
      selector: "button",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Clear workout focus" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0]?.[0].body).toMatchObject({
    dateIntent: { kind: "calendar", date: "2026-10-08" },
    notes: "",
    workoutFocus: "",
  });
}, 60000);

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
        newWorkoutContext: {},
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
      expect(JSON.parse(requireEntry(outbound[0]))).toMatchObject({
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
            newWorkoutContext={{}}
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
      newWorkoutContext: {},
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
    await screen.findByRole("button", { name: /Browse the catalog/ }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /^Add from catalog Pushups/ }),
  );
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
  const draftStorage = createInMemoryWorkoutDraftStorage();
  function Form() {
    const workflow = useNewWorkoutFormWorkflow({
      user,
      exercises: [],
      newWorkoutContext: {},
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

it("resumes a timed lift, excludes pauses, and records actual rest across exercises", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const advance = (seconds: number) =>
    vi.setSystemTime(Date.now() + seconds * 1000);
  const draftStorage = createWorkoutDraftStorage(localStorage);
  draftStorage.save(
    {
      date: new Date().toISOString(),
      exercises: [
        { name: "Bench", sets: [] },
        { name: "Farmer's Walk", sets: [] },
        { name: "Treadmill", sets: [] },
      ],
    },
    user.id,
  );
  async function open(index: number) {
    cleanup();
    await mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        draftStorage={draftStorage}
        search={{ exerciseIndex: index }}
      />
    ));
    await screen.findByRole("region", { name: "Set timer" });
  }
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const enter = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  await open(0);
  expect(
    screen.getByRole("button", { name: "Edit next set" }),
  ).toHaveTextContent(/^Next set/);
  click("Start set");
  expect(screen.getByRole("heading", { name: "Next set" })).toHaveFocus();
  enter("Weight (lb)", "135");
  enter("Reps", "8");
  click("Start timer");
  expect(
    screen.getByRole("button", { name: "Edit current set" }),
  ).toHaveTextContent(/^1/);
  click("Edit current set");
  expect(screen.getByRole("heading", { name: "Edit set 1" })).toHaveFocus();
  click("Update set");
  advance(18);
  click("Pause workout");
  advance(60);
  click("Resume workout");
  await open(0);
  advance(20);
  click("Finish set");
  expect(screen.getByRole("button", { name: "Edit set 1" })).toHaveTextContent(
    "0:38",
  );
  advance(12);
  click("+15s");
  expect(screen.getByRole("group", { name: "Rest timer" })).toHaveTextContent(
    "1:45 target",
  );
  click("Edit set 1");
  expect(screen.getByRole("heading", { name: "Edit timed set" })).toHaveFocus();
  expect(screen.getByRole("combobox", { name: "Tracking" })).toHaveValue(
    "lift",
  );
  enter("Reps", "7");
  click("Update set");
  await open(1);
  advance(55);
  click("Start set");
  enter("Weight per hand (lb)", "50");
  enter("Distance (m, optional)", "40");
  click("Start timer");
  expect(
    screen.getByRole("button", { name: "Cancel countdown" }),
  ).toBeEnabled();
  advance(50);
  await open(1);
  click("Finish set");
  await open(2);
  advance(20);
  click("Edit next interval");
  enter("Speed (mph, optional)", "6");
  enter("Grade (%, optional)", "1");
  click("Update set");
  click("Start interval");
  advance(300);
  click("Finish interval");
  const sets = draftStorage.load(user.id)?.exercises.map((e) => e.sets[0]);
  expect(sets).toMatchObject([
    {
      weight: 135,
      reps: 7,
      timing: { kind: "lift", seconds: 38, restSeconds: 72 },
    },
    {
      setType: "timed",
      reps: 0,
      timing: {
        kind: "carry",
        seconds: 45,
        poundsPerHand: 50,
        distanceMeters: 40,
        restSeconds: 20,
      },
    },
    {
      setType: "timed",
      reps: 0,
      timing: { kind: "cardio", seconds: 300, speedMph: 6, gradePercent: 1 },
    },
  ]);
  expect(requireEntry(sets?.[2]).timing?.restSeconds).toBeUndefined();
  const outbound: string[] = [];
  const config = client.getConfig();
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (input) => {
      if (!(input instanceof Request) || input.method !== "POST")
        throw new Error("Expected workout POST");
      outbound.push(await input.text());
      return Response.json({ success: true });
    },
  });
  try {
    cleanup();
    await mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        draftStorage={draftStorage}
        search={{}}
      />
    ));
    await screen.findByRole(
      "button",
      { name: "Pause workout" },
      { timeout: 15000 },
    );
    expect(screen.getByLabelText("Workout time")).toHaveTextContent("7:55");
    advance(600);
    click("Pause workout");
    click("Edit time");
    enter("Minutes and seconds", "7:55");
    click("Update time");
    fireEvent.click(
      await screen.findByRole("button", { name: "Save" }, { timeout: 15000 }),
    );
    await waitFor(() => expect(outbound).toHaveLength(1));
    const payload = JSON.parse(requireEntry(outbound[0]));
    expect(payload.durationSeconds).toBe(475);
    expect(payload).not.toHaveProperty("clock");
    expect(payload.exercises[1].sets[0].timing.kind).toBe("carry");
  } finally {
    client.setConfig(config);
  }
}, 40000);

it.each(["pause", "completed set", "timer reset"])(
  "does not overwrite a %s from another tab during a form edit",
  async (change) => {
    const storage = createWorkoutDraftStorage(localStorage);
    const clock = {
      origin: Date.now() - 10000,
      phase: { type: "ready" as const },
    };
    const values = {
      date: new Date().toISOString(),
      exercises: [],
      clock: change === "timer reset" ? undefined : clock,
    };
    storage.save(values, user.id);
    function Form() {
      const { form } = useNewWorkoutFormWorkflow({
        user,
        exercises: [],
        newWorkoutContext: {},
        draftStorage: storage,
      });
      return (
        <form.Field name="notes">
          {(field) => (
            <button onClick={() => field.handleChange("second tab")}>
              Change notes
            </button>
          )}
        </form.Field>
      );
    }
    await mount("/workouts/new", () => <Form />);
    const button = await screen.findByRole("button", { name: "Change notes" });
    const pausedAt = Date.now();
    if (change === "pause") {
      storage.save({ ...values, clock: { ...clock, pausedAt } }, user.id);
    } else {
      storage.save(
        {
          ...values,
          exercises: [
            {
              name: "Bench",
              sets: [
                {
                  reps: 8,
                  weight: 135,
                  setType: "working",
                  timing: { kind: "lift", seconds: 10, restTargetSeconds: 90 },
                },
              ],
            },
          ],
          clock:
            change === "timer reset"
              ? undefined
              : {
                  ...clock,
                  phase: {
                    type: "rest",
                    name: "Bench",
                    exerciseIndex: 0,
                    index: 0,
                    end: 10,
                    target: 90,
                  },
                },
        },
        user.id,
      );
    }
    const newer = storage.load(user.id);
    expect(newer?.clock?.phase.type).toBe(
      change === "pause"
        ? "ready"
        : change === "timer reset"
          ? undefined
          : "rest",
    );
    fireEvent.click(button);
    expect(storage.load(user.id)).toEqual(newer);
  },
);

it("offers an extra set after finishing a Luna chat plan and reopening it", async () => {
  const workout = toWorkoutFormDraft({
    date: new Date().toISOString(),
    exercises: [
      { name: "Bench", sets: [{ reps: 5, weight: 90, setType: "working" }] },
    ],
  });
  if (!workout) throw new Error("Expected an editable workout");
  lunaWorkoutDraftStorage.save(user.id, {
    conversationId: 3,
    sourceRunId: 4,
    workout,
  });
  const open = async () => {
    const draft = lunaWorkoutDraftStorage.load(user.id);
    if (!draft) throw new Error("Missing Luna draft");
    await mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        search={{ exerciseIndex: 0 }}
        lunaEditor={{ userId: user.id, draft }}
      />
    ));
    await screen.findByRole(
      "button",
      { name: "Start set" },
      { timeout: 10000 },
    );
  };
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Start set" }));
  fireEvent.click(await screen.findByRole("button", { name: "Finish set" }));
  cleanup();
  await open();
  expect(
    screen.getByRole("button", { name: "Edit extra set" }),
  ).toHaveTextContent("Extra set");
}, 30000);

it("times untimed MCP draft sets in order without appending an extra row", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = Date.now();
  const storage = createWorkoutDraftStorage(localStorage);
  storage.save(
    {
      date: new Date(now).toISOString(),
      exercises: [
        {
          name: "Bench",
          sets: [
            {
              reps: 8,
              weight: 135,
              setType: "working",
              timing: { kind: "lift", seconds: 30, restTargetSeconds: 90 },
            },
            { reps: 5, weight: 90, setType: "warmup" },
            { reps: 3, weight: 110, setType: "working" },
          ],
        },
      ],
      clock: {
        origin: now - 200000,
        phase: {
          type: "rest",
          exerciseIndex: 0,
          name: "Bench",
          index: 0,
          end: 100,
          target: 90,
        },
      },
    },
    user.id,
  );
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{}}
      workoutsFocus={[]}
      draftStorage={storage}
      search={{
        exerciseIndex: 0,
        assistantCopy: "55cfdc82-3f73-418f-b4ce-7264391fa991",
      }}
    />
  ));
  const click = async (name: string) =>
    fireEvent.click(
      await screen.findByRole("button", { name }, { timeout: 10000 }),
    );
  await screen.findByRole("button", { name: "Start set" }, { timeout: 10000 });
  const row = (n: number) =>
    screen.getByRole("button", { name: "Edit set " + n });
  expect(row(2)).toHaveTextContent("90 lb × 5 reps");
  expect(row(2)).toHaveTextContent("Warmup");
  await click("Edit set 3");
  const weight = await screen.findByLabelText("Weight (lb)");
  expect(weight).toHaveValue(110);
  fireEvent.change(weight, { target: { value: "115" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Warmup" }));
  await click("Update set");
  expect(row(2)).toHaveTextContent("90 lb × 5 reps");
  expect(row(3)).toHaveTextContent("115 lb × 3 reps");
  expect(row(3)).toHaveTextContent("Warmup");
  expect(screen.queryByRole("button", { name: "Edit extra set" })).toBeNull();
  await click("Start set");
  expect(storage.load(user.id)?.clock?.phase).toMatchObject({
    type: "active",
    index: 1,
  });
  await click("Cancel set");
  await click("Start set");
  vi.setSystemTime(now + 15000);
  await click("Finish set");
  expect(row(3)).toHaveTextContent("115 lb × 3 reps");
  await click("Start set");
  vi.setSystemTime(now + 35000);
  await click("Finish set");
  expect(storage.load(user.id)?.exercises[0]?.sets).toMatchObject([
    { timing: { seconds: 30, restSeconds: 100 } },
    { weight: 90, reps: 5, setType: "warmup", timing: { seconds: 15 } },
    { weight: 115, reps: 3, setType: "warmup", timing: { seconds: 20 } },
  ]);
  expect(
    screen.getByRole("button", { name: "Edit extra set" }),
  ).toHaveTextContent("Extra set");
}, 30000);

it("shows rest immediately before the next planned set across and within exercises", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = Date.now();
  const draftStorage = createWorkoutDraftStorage(localStorage);
  draftStorage.save(
    {
      date: new Date(now).toISOString(),
      exercises: [
        {
          name: "Bench",
          sets: [
            {
              reps: 8,
              weight: 135,
              setType: "working",
              timing: { kind: "lift", seconds: 30, restTargetSeconds: 90 },
            },
          ],
        },
        {
          name: "Cable overhead extension",
          sets: [
            { reps: 12, weight: 65, setType: "working" },
            { reps: 12, weight: 65, setType: "working" },
          ],
        },
      ],
      clock: {
        origin: now - 77000,
        phase: {
          type: "rest",
          exerciseIndex: 0,
          name: "Bench",
          index: 0,
          end: 30,
          target: 90,
        },
      },
    },
    user.id,
  );
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{}}
      workoutsFocus={[]}
      draftStorage={draftStorage}
      search={{ exerciseIndex: 1 }}
    />
  ));
  const rest = await screen.findByRole("group", { name: "Rest timer" });
  const button = (name: string) => screen.getByRole("button", { name });
  expect(rest).toHaveTextContent("after Bench");
  expect(rest).toAppearBefore(button("Edit set 1"));
  fireEvent.click(button("Start set"));
  expect(screen.queryByRole("group", { name: "Rest timer" })).toBeNull();
  vi.setSystemTime(now + 30000);
  fireEvent.click(button("Finish set"));
  const nextRest = screen.getByRole("group", { name: "Rest timer" });
  expect(button("Edit set 1")).toAppearBefore(nextRest);
  expect(nextRest).toAppearBefore(button("Edit set 2"));
}, 30000);

it("keeps rest attached to the right set after deleting an earlier row and cancelling a start", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = Date.now();
  const storage = createWorkoutDraftStorage(localStorage);
  storage.save(
    {
      date: new Date(now).toISOString(),
      exercises: [
        {
          name: "Bench",
          sets: [
            { reps: 5, weight: 90, setType: "warmup" },
            {
              reps: 8,
              weight: 135,
              setType: "working",
              timing: { kind: "lift", seconds: 30, restTargetSeconds: 90 },
            },
          ],
        },
      ],
      clock: {
        origin: now - 200000,
        phase: {
          type: "rest",
          exerciseIndex: 0,
          name: "Bench",
          index: 1,
          end: 100,
          target: 90,
        },
      },
    },
    user.id,
  );
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{}}
      workoutsFocus={[]}
      draftStorage={storage}
      search={{ exerciseIndex: 0 }}
    />
  ));
  const click = async (name: string) =>
    fireEvent.click(
      await screen.findByRole("button", { name }, { timeout: 10000 }),
    );
  await click("Edit set 1");
  await click("Remove Set");
  expect(storage.load(user.id)?.clock?.phase).toMatchObject({
    type: "rest",
    index: 0,
  });
  expect(screen.getByRole("group", { name: "Rest timer" })).toHaveTextContent(
    "Ready",
  );
  expect(screen.queryByRole("button", { name: "Add Set" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Repeat last set" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Edit next set" }),
  ).toHaveTextContent("Next set");
  await click("Start set");
  expect(
    screen.getByRole("button", { name: "Edit current set" }),
  ).toHaveTextContent(/^2/);
  vi.setSystemTime(now + 5000);
  await click("Cancel set");
  expect(
    screen.getByRole("button", { name: "Edit next set" }),
  ).toHaveTextContent("Next set");
  expect(storage.load(user.id)?.exercises[0]?.sets).toHaveLength(1);
  await click("Start set");
  expect(
    screen.getByRole("button", { name: "Edit set 1" }),
  ).toHaveAccessibleDescription("Rest after: 1:45");
  vi.setSystemTime(now + 30000);
  await click("Finish set");
  expect(
    screen.getByRole("button", { name: "Edit set 1" }),
  ).toHaveAccessibleDescription("Rest after: 1:45");
  expect(
    screen.getByRole("button", { name: "Edit set 2" }),
  ).toHaveAccessibleDescription("Rest after: Not recorded");
  expect(storage.load(user.id)?.exercises[0]?.sets).toMatchObject([
    { timing: { seconds: 30, restSeconds: 105 } },
    { timing: { seconds: 25 } },
  ]);
  await click("Edit set 2");
  await click("Remove Set");
  expect(storage.load(user.id)?.clock?.phase.type).toBe("ready");
  expect(screen.queryByRole("group", { name: "Rest timer" })).toBeNull();
}, 30000);

it("reopens an assistant copy untimed after an accidental start at home", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const post = stubParityTransport();
  const workout = {
    ...parityWorkout(0),
    assistantDraftId: "d706d19f-d01d-435a-850c-0cbb4144bc7a",
  };
  const copy = await startWorkoutDraft(user.id, workout);
  if (typeof copy === "string") throw new Error(copy);
  const open = () =>
    mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        search={{ assistantCopy: copy.id }}
        draftStorage={assistantCopyStorage(user.id, copy.id)}
      />
    ));
  const click = async (name: string) =>
    fireEvent.click(
      await screen.findByRole("button", { name }, { timeout: 15000 }),
    );
  await open();
  await click("Start timer");
  vi.setSystemTime(Date.now() + 60000);
  await click("Pause workout");
  await click("Reset timer");
  cleanup();
  vi.setSystemTime(Date.now() + 7200000);
  await open();
  await click("Start timer");
  vi.setSystemTime(Date.now() + 2700000);
  const historyKey = getWorkoutListQueryOptions(user).queryKey;
  queryClient.setQueryData(historyKey, []);
  post.mockRejectedValueOnce(new Error("Connection lost"));
  await click("Save");
  expect(await screen.findByText(/Couldn’t confirm the save/)).toBeVisible();
  expect(assistantCopyStorage(user.id, copy.id).load()?.assistantDraftId).toBe(
    workout.assistantDraftId,
  );
  cleanup();
  expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(true);
  vi.setSystemTime(Date.now() + 90000);
  await open();
  await click("Save");
  await waitFor(() =>
    expect(assistantCopyStorage(user.id, copy.id).load()).toBeNull(),
  );
  const requests = post.mock.calls
    .filter(([request]) => request.url === "/workouts")
    .map(([request]) => request.body);
  expect(requests).toEqual([
    { ...workout, durationSeconds: 2700 },
    { ...workout, durationSeconds: 2700 },
  ]);
}, 40000);

it("lets an unlinked assistant copy be saved again after a lost reply", async () => {
  const post = stubParityTransport();
  const copy = await startWorkoutDraft(user.id, parityWorkout(0));
  if (typeof copy === "string") throw new Error(copy);
  const storage = assistantCopyStorage(user.id, copy.id);
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={user}
      exercises={[]}
      newWorkoutContext={{}}
      workoutsFocus={[]}
      search={{ assistantCopy: copy.id }}
      draftStorage={storage}
    />
  ));
  post.mockRejectedValueOnce(new Error("Connection lost"));
  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  expect(
    await screen.findByText(/Saving again won’t log it twice/),
  ).toBeVisible();
  expect(storage.load()?.saveKey).toBeDefined();
  storage.clear();
});

it("repeats a manual save with one key and time after a lost reply and reload", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const post = stubParityTransport();
  const storage = createWorkoutDraftStorage(localStorage);
  storage.save(parityWorkout(0), user.id);
  const open = () =>
    mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        search={{}}
        draftStorage={storage}
      />
    ));
  const click = async (name: string) =>
    fireEvent.click(
      await screen.findByRole("button", { name }, { timeout: 15000 }),
    );
  await open();
  await click("Start timer");
  vi.setSystemTime(Date.now() + 2700000);
  post.mockRejectedValueOnce(new Error("Connection lost"));
  await click("Save");
  expect(
    await screen.findByText(/Saving again won’t log it twice/),
  ).toBeVisible();

  cleanup();
  vi.setSystemTime(Date.now() + 90000);
  await open();
  post.mockRejectedValueOnce({ status: 409, message: "Already saved" });
  await click("Save");
  expect(
    await screen.findByText(/This draft has already been saved/),
  ).toBeVisible();
  expect(storage.load(user.id)).not.toBeNull();

  await click("Save");
  await waitFor(() => expect(storage.load(user.id)).toBeNull());
  const saves = () =>
    post.mock.calls
      .map(([request]) => request)
      .filter(({ url }) => url === "/workouts");
  const keyOf = (index: number) =>
    new Headers(saves()[index]?.headers as HeadersInit).get("Idempotency-Key");
  expect(saves()).toHaveLength(3);
  expect(saves()[0]?.body).toMatchObject({ durationSeconds: 2700 });
  expect(saves()[0]?.body).not.toHaveProperty("saveKey");
  expect(saves()[1]?.body).toEqual(saves()[0]?.body);
  expect(keyOf(0)).toMatch(/^[0-9a-f-]{36}$/);
  expect(keyOf(1)).toBe(keyOf(0));
  expect(keyOf(2)).toBe(keyOf(0));

  // The next workout is a different draft.
  cleanup();
  storage.save(parityWorkout(0), user.id);
  await open();
  await click("Save");
  await waitFor(() => expect(saves()).toHaveLength(4));
  expect(keyOf(3)).toMatch(/^[0-9a-f-]{36}$/);
  expect(keyOf(3)).not.toBe(keyOf(0));
}, 60000);

it.each([false, true])(
  "finishes an assistant save after leaving the editor (newer edits: %s)",
  async (edited) => {
    const post = stubParityTransport();
    const workout = {
      ...parityWorkout(0),
      assistantDraftId: "d706d19f-d01d-435a-850c-0cbb4144bc7a",
    };
    const copy = await startWorkoutDraft(user.id, workout);
    if (typeof copy === "string") throw new Error(copy);
    const storage = assistantCopyStorage(user.id, copy.id);
    await mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        search={{ assistantCopy: copy.id }}
        draftStorage={storage}
      />
    ));
    let finishSave!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    post.mockImplementationOnce(async () => {
      await pending;
      return { data: { message: "Saved" } };
    });
    const key = ["assistant-drafts", user.id];
    queryClient.setQueryData(key, []);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.objectContaining({ url: "/workouts" }),
      ),
    );
    cleanup();
    if (edited) storage.save({ ...workout, notes: "Another tab" });
    finishSave();
    await waitFor(() =>
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true),
    );
    if (edited) expect(storage.load()?.notes).toBe("Another tab");
    else expect(storage.load()).toBeNull();
    storage.clear();
  },
);

it("clears an accidental start on a Luna draft and saves it untimed", async () => {
  const post = stubParityTransport();
  const workout = parityWorkout(3);
  await openParityWorkout(workout, "luna");
  fireEvent.click(await screen.findByRole("button", { name: "Start timer" }));
  fireEvent.click(screen.getByRole("button", { name: "Pause workout" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset timer" }));
  expect(screen.getByRole("button", { name: "Start timer" })).toBeEnabled();
  expect(lunaWorkoutDraftStorage.load(user.id)?.workout.clock).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        url: lunaLogUrl,
        body: expect.objectContaining({
          workout: expect.objectContaining(workout),
        }),
      }),
    ),
  );
  const saved = post.mock.calls.find(
    ([request]) => request.url === lunaLogUrl,
  )?.[0].body;
  expect(saved).not.toHaveProperty("workout.durationSeconds");
}, 30000);

it("confirms zero time, keeps measurements across reload and starts a fresh clock", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const post = stubParityTransport();
  const storage = createWorkoutDraftStorage(localStorage);
  const timing = { kind: "lift" as const, seconds: 30, restTargetSeconds: 90 };
  const exercises = [
    {
      name: "Bench",
      sets: [
        {
          reps: 8,
          weight: 135,
          setType: "working" as const,
          timing: { ...timing, restSeconds: 70 },
        },
        { reps: 6, weight: 135, setType: "working" as const, timing },
      ],
    },
  ];
  storage.save(
    {
      date: new Date().toISOString(),
      exercises,
      durationSeconds: 150,
      clock: {
        origin: Date.now() - 150000,
        phase: {
          type: "rest",
          name: "Bench",
          exerciseIndex: 0,
          index: 1,
          end: 130,
          target: 90,
        },
      },
    },
    user.id,
  );
  const open = () =>
    mount("/workouts/new", () => (
      <NewWorkoutPage
        user={user}
        exercises={[]}
        newWorkoutContext={{}}
        workoutsFocus={[]}
        search={{}}
        draftStorage={storage}
      />
    ));
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Pause workout" }));
  click("Reset timer");
  click("Cancel");
  expect(storage.load(user.id)?.clock?.phase.type).toBe("rest");
  click("Edit time");
  fireEvent.change(screen.getByLabelText("Minutes and seconds"), {
    target: { value: "0:00" },
  });
  click("Update time");
  const dialog = screen.getByRole("dialog", { name: "Reset workout timer?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Reset timer" }));
  expect(storage.load(user.id)?.exercises).toEqual(exercises);
  expect(storage.load(user.id)?.durationSeconds).toBeUndefined();
  cleanup();
  vi.setSystemTime(Date.now() + 7200000);
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Start timer" }));
  vi.setSystemTime(Date.now() + 2700000);
  click("Save");
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/workouts",
        body: expect.objectContaining({ durationSeconds: 2700, exercises }),
      }),
    ),
  );
}, 30000);

it("requires an exercise before saving an empty demo workout", async () => {
  await mount("/workouts/new", () => (
    <NewWorkoutPage
      user={null}
      exercises={[]}
      newWorkoutContext={{}}
      workoutsFocus={[]}
      search={{}}
    />
  ));
  expect(await screen.findByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("link", { name: "Add Exercise" })).toBeVisible();
});

it("blocks a new timer while saving a workout", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const save = vi.spyOn(client, "post").mockImplementation(async ({ url }) => {
    if (url === "/ai/workout-draft/logged-weights") return { data: [] };
    await pending;
    return { data: { message: "Saved" } };
  });
  await openParityWorkout(parityWorkout(0), "manual");
  fireEvent.click(
    await screen.findByRole("button", { name: "Save" }, { timeout: 15000 }),
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ url: "/workouts" }),
    ),
  );
  const button = screen.getByRole("button", { name: "Start timer" });
  try {
    fireEvent.click(button);
    expect(
      createWorkoutDraftStorage(localStorage).load(user.id)?.clock,
    ).toBeUndefined();
    expect(button).toBeDisabled();
  } finally {
    await act(async () => finish());
  }
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Start timer" })).toBeEnabled(),
  );
}, 30000);

it("keeps zero and trailing rest with their editable sets after a rep change", async () => {
  const timing = { kind: "lift" as const, seconds: 32, restTargetSeconds: 90 };
  await mount("/workouts/$workoutId/edit", () => (
    <EditWorkoutPage
      user={user}
      exercises={[]}
      workoutId={1}
      workoutsFocus={[]}
      search={{ exerciseIndex: 0 }}
      workout={{
        date: "2026-10-08T12:00:00Z",
        exercises: [
          {
            name: "Bench",
            sets: [
              {
                weight: 135,
                reps: 8,
                setType: "working",
                timing: { ...timing, restSeconds: 75 },
              },
              {
                weight: 135,
                reps: 7,
                setType: "working",
                timing: { ...timing, restSeconds: 0 },
              },
            ],
          },
        ],
      }}
    />
  ));
  const first = await screen.findByRole("button", { name: "Edit set 1" });
  expect(first).toHaveTextContent("0:32 work");
  expect(first).toHaveAccessibleDescription("Rest after: 1:15");
  fireEvent.click(first);
  fireEvent.change(screen.getByLabelText("Reps"), { target: { value: "9" } });
  fireEvent.click(screen.getByRole("button", { name: "Update set" }));
  expect(screen.getByRole("button", { name: "Edit set 1" })).toHaveTextContent(
    "135 lb × 9",
  );
  expect(
    screen.getByRole("button", { name: "Edit set 1" }),
  ).toHaveAccessibleDescription("Rest after: 1:15");
  expect(
    screen.getByRole("button", { name: "Edit set 2" }),
  ).toHaveAccessibleDescription("Rest after: 0:00 before next set");
});

it("keeps measured rest with its set and distinguishes zero, missing and trailing rest", () => {
  const timing = { kind: "lift" as const, seconds: 35, restTargetSeconds: 120 };
  const lift = { weight: 135, reps: 8, set_type: "working" };
  render(
    <SetHistory
      label="Bench press sets"
      sets={[
        {
          ...lift,
          set_id: 1,
          set_type: "warmup",
          timing: { ...timing, restSeconds: 0 },
        },
        { ...lift, set_id: 2, timing },
        { ...lift, set_id: 3 },
        { ...lift, set_id: 4, timing: { ...timing, restSeconds: 155 } },
      ]}
    />,
  );
  const table = within(screen.getByRole("table", { name: "Bench press sets" }));
  expect(table.getByRole("columnheader", { name: "Rest after" })).toBeVisible();
  expect(table.getAllByRole("cell", { name: "0:35 work" })).toHaveLength(3);
  const warmup = within(table.getByRole("row", { name: /Warmup/ }));
  expect(warmup.getByRole("cell", { name: "0:00 rest" })).toBeVisible();
  expect(
    table.getByRole("cell", { name: "2:35 rest before next set" }),
  ).toBeVisible();
  expect(table.getAllByRole("cell", { name: "Not recorded" })).toHaveLength(3);
  expect(table.getByText("1,080 vol")).toBeVisible();
  expect(table.queryByRole("button")).toBeNull();
});

it("shows work and logged rest for a cardio session without strength totals", () => {
  render(
    <>
      <WorkoutDetailSummaryCards
        uniqueExercises={1}
        totalSets={2}
        totalReps={0}
        totalVolume={0}
        workSeconds={600}
        restSeconds={42}
      />
      <SetHistory
        label="Intervals"
        sets={[
          {
            set_id: 1,
            set_type: "timed",
            reps: 0,
            timing: {
              kind: "cardio",
              seconds: 300,
              restTargetSeconds: 60,
              restSeconds: 42,
              speedMph: 6,
              gradePercent: 0,
            },
          },
        ]}
      />
    </>,
  );
  expect(screen.getByText("Work time")).toBeVisible();
  expect(screen.getByText("10:00")).toBeVisible();
  expect(screen.getByText("Logged rest")).toBeVisible();
  expect(screen.getAllByText("0:42")).toHaveLength(2);
  expect(screen.getByText("6 mph · 0% grade")).toBeVisible();
  expect(screen.getByRole("cell", { name: "5:00 work" })).toBeVisible();
  expect(
    screen.getByRole("cell", { name: "0:42 rest before next set" }),
  ).toBeVisible();
  expect(screen.queryByText(/reps|volume|\blbs?\b/i)).toBeNull();
});

it.each([0, 8])(
  "keeps missing rest distinct from zero in a timed workout summary with %i reps",
  (totalReps) => {
    const summary = {
      uniqueExercises: 1,
      totalSets: 1,
      totalReps,
      totalVolume: totalReps * 135,
      workSeconds: 45,
    };
    const { rerender } = render(<WorkoutDetailSummaryCards {...summary} />);
    expect(screen.getByText("Logged rest")).toBeVisible();
    expect(screen.getByText("—")).toBeVisible();
    expect(screen.getByText("0:45")).toBeVisible();
    if (totalReps) expect(screen.getByText("1,080")).toBeVisible();
    rerender(
      <WorkoutDetailSummaryCards
        {...summary}
        restSeconds={0}
      />,
    );
    expect(screen.getByText("0:00")).toBeVisible();
  },
);

it("keeps units and reps when the same exercise mixes lifts and timed sets", () => {
  render(
    <SetHistory
      label="Mixed sets"
      sets={[
        { set_id: 4, set_type: "working", weight: 0, reps: 1 },
        {
          set_id: 5,
          set_type: "timed",
          reps: 0,
          timing: {
            kind: "carry",
            seconds: 45,
            restTargetSeconds: 90,
            poundsPerHand: 42.5,
            distanceMeters: 50,
          },
        },
      ]}
    />,
  );
  expect(screen.getByRole("row", { name: /0 lb × 1 rep/ })).toBeVisible();
  expect(
    screen.getByRole("cell", { name: "42.5 lb/hand · 50 m" }),
  ).toBeVisible();
  expect(screen.getByRole("cell", { name: "0:45 work" })).toBeVisible();
  expect(screen.queryByText("0:00")).toBeNull();
});
