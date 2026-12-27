import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExercisecatalogEntry,
  WorkoutCreateWorkoutHttpBody,
  WorkoutUpdateWorkoutRequest,
} from "@/client";
import { client } from "@/client/client.gen";
import type { DbExercise } from "@/features/exercises/api/exercises";
import { useAppForm } from "@/hooks/form";
import {
  type AddedExerciseMatch,
  AddExerciseScreen,
} from "../add-exercise-screen";

const entry = (
  id: string,
  name: string,
  equipment: string,
  muscle: string,
): ExercisecatalogEntry => ({
  id,
  name,
  equipment,
  primaryMuscles: [muscle],
  secondaryMuscles: [],
});
const catalog = [
  entry("Hammer_Curls", "Hammer Curls", "dumbbell", "biceps"),
  entry("JM_Press", "JM Press", "barbell", "triceps"),
  entry("Leg_Press", "Leg Press", "machine", "quadriceps"),
  entry("Overhead", "Standing Military Press", "barbell", "shoulders"),
  entry("Pushups", "Pushups", "body only", "chest"),
];
const library: DbExercise[] = [
  { id: 1, name: "Bench press" },
  { id: 2, name: "Hammer chest press" },
  { id: 3, name: "JM press" },
  { id: 4, name: "Landmine press" },
  { id: 5, name: "My overhead", catalog_id: "Overhead" },
  { id: 6, name: "Machine press" },
];
const originalConfig = client.getConfig();
const loadCatalog = vi.fn<typeof fetch>();
const wasOnline = onlineManager.isOnline();

beforeEach(() => {
  loadCatalog.mockImplementation(async () => Response.json(catalog));
  client.setConfig({ baseUrl: "http://localhost/api", fetch: loadCatalog });
});
afterEach(() => {
  onlineManager.setOnline(wasOnline);
  client.setConfig(originalConfig);
  loadCatalog.mockReset();
});

function Harness({
  exercises,
  isDemoMode,
}: {
  exercises: DbExercise[];
  isDemoMode: boolean;
}) {
  const [closed, setClosed] = useState(false);
  const [match, setMatch] = useState<AddedExerciseMatch>();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity, retry: false } },
      }),
  );
  const defaultValues: WorkoutCreateWorkoutHttpBody &
    WorkoutUpdateWorkoutRequest = {
    date: new Date().toISOString(),
    exercises: [],
    notes: "",
    workoutFocus: "",
  };
  const form = useAppForm({ defaultValues, onSubmit: async () => undefined });

  if (closed) return <h1>Workout editor</h1>;
  return (
    <QueryClientProvider client={queryClient}>
      <form.Subscribe
        selector={(state) => state.values.exercises}
        children={(draft) => (
          <pre data-testid="draft">{JSON.stringify(draft)}</pre>
        )}
      />
      <pre data-testid="match">
        {match && `${match.exerciseId} ${match.entry.id}`}
      </pre>
      <AddExerciseScreen
        form={form}
        exercises={exercises}
        isDemoMode={isDemoMode}
        onAddExercise={(_, next) => setMatch(next)}
        onBack={() => setClosed(true)}
      />
    </QueryClientProvider>
  );
}
function mount(exercises = library, { isDemoMode = false } = {}) {
  render(
    <Harness
      exercises={exercises}
      isDemoMode={isDemoMode}
    />,
  );
  return userEvent.setup();
}
const draft = () => JSON.parse(screen.getByTestId("draft").textContent ?? "[]");
const searchBox = () => screen.getByRole("textbox", { name: /^Search/ });
const group = (name: string) =>
  within(screen.getByRole("region", { name }))
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("one search over both lists", () => {
  it("keeps the catalog in view, then shows all of the user's matches", async () => {
    const user = mount();
    await screen.findByRole("button", { name: "Catalog (4)" });
    await user.type(searchBox(), "press");

    expect(group("Your exercises")).toEqual([
      "Use your exercise Bench press",
      "Use your exercise Hammer chest press",
      "Use your exercise JM press",
      "Show all 6",
    ]);
    expect(group("From the catalog")).toEqual([
      "Add from catalog JM Press, barbell, triceps, you have this",
      "Add from catalog Leg Press, machine, quadriceps",
    ]);
    expect(group("Not listed?")).toEqual([
      expect.stringContaining("Create “press”"),
    ]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Matches: 6 of your exercises, 2 from the catalog",
    );
    expect(searchBox()).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Show all 6" }));
    expect(group("Your exercises")).toHaveLength(6);
    expect(
      screen.getByRole("button", { name: "Use your exercise Landmine press" }),
    ).toHaveFocus();
  });

  it("keeps the search when the filter changes", async () => {
    const user = mount();
    await user.type(searchBox(), "press");
    await user.click(await screen.findByRole("button", { name: "Yours (6)" }));
    expect(group("Your exercises")).toHaveLength(6);
    expect(
      screen.queryByRole("region", { name: "From the catalog" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Catalog (2)" }));
    expect(searchBox()).toHaveValue("press");
    expect(
      screen.queryByRole("region", { name: "Your exercises" }),
    ).not.toBeInTheDocument();
    expect(group("From the catalog")).toHaveLength(2);
  });

  it("marks linked exercises only, and finds them by their catalog name", async () => {
    const user = mount();
    await screen.findByRole("button", {
      name: "Use your exercise My overhead, barbell, linked to the catalog",
    });
    expect(
      screen.getByRole("button", { name: "Use your exercise JM press" }),
    ).toHaveTextContent(/^JM press$/);

    await user.type(searchBox(), "military");
    expect(group("Your exercises")).toEqual([
      "Use your exercise My overhead, barbell, linked to the catalog",
    ]);
    expect(
      screen.queryByRole("region", { name: "From the catalog" }),
    ).not.toBeInTheDocument();
  });

  it("opens the catalog from an empty search", async () => {
    const user = mount();
    await user.click(
      await screen.findByRole("button", {
        name: /Browse the catalog.*4 more exercises/,
      }),
    );
    expect(group("From the catalog")).toHaveLength(4);
    expect(
      screen.getByRole("heading", { name: "From the catalog" }),
    ).toHaveFocus();
  });

  it("goes back to the workout", async () => {
    const user = mount();
    await user.click(screen.getByRole("button", { name: "Back to workout" }));
    expect(
      screen.getByRole("heading", { name: "Workout editor" }),
    ).toBeVisible();
  });
});

describe("choosing an exercise", () => {
  it("uses the user's own exercise as it is", async () => {
    const user = mount();
    await user.click(
      screen.getByRole("button", { name: "Use your exercise Bench press" }),
    );
    expect(draft()).toEqual([{ name: "Bench press", sets: [] }]);
    expect(screen.getByTestId("match")).toBeEmptyDOMElement();
  });

  it("links a new exercise to the chosen entry", async () => {
    const user = mount();
    await user.type(searchBox(), "hammer");
    await user.click(
      await screen.findByRole("button", {
        name: /^Add from catalog Hammer Curls/,
      }),
    );
    expect(draft()).toEqual([
      { name: "Hammer Curls", catalog_id: "Hammer_Curls", sets: [] },
    ]);
    expect(screen.getByTestId("match")).toBeEmptyDOMElement();
  });

  it("uses the same-named exercise and only suggests the link", async () => {
    const user = mount();
    await user.type(searchBox(), "jm");
    await user.click(
      await screen.findByRole("button", { name: /^Add from catalog JM Press/ }),
    );
    expect(draft()).toEqual([{ name: "JM press", sets: [] }]);
    expect(screen.getByTestId("match")).toHaveTextContent("3 JM_Press");
  });

  it("does not suggest replacing a link the user already chose", async () => {
    const user = mount([{ id: 3, name: "JM press", catalog_id: "Pushups" }]);
    await user.type(searchBox(), "jm");
    await user.click(
      await screen.findByRole("button", { name: /^Add from catalog JM Press/ }),
    );
    expect(draft()).toEqual([{ name: "JM press", sets: [] }]);
    expect(screen.getByTestId("match")).toBeEmptyDOMElement();
  });

  it("keeps a typed name unlinked even when it matches the catalog", async () => {
    const user = mount();
    await user.type(searchBox(), "Pushups");
    await user.click(screen.getByRole("button", { name: /^Create/ }));
    expect(draft()).toEqual([{ name: "Pushups", sets: [] }]);
  });
});

describe("without the catalog", () => {
  const usesOwnAndCreates = async (user: ReturnType<typeof mount>) => {
    await user.click(
      screen.getByRole("button", { name: /^Use your exercise Bench press/ }),
    );
    await user.type(searchBox(), "Zercher squat");
    await user.click(screen.getByRole("button", { name: /^Create/ }));
    expect(draft()).toEqual([
      { name: "Bench press", sets: [] },
      { name: "Zercher squat", sets: [] },
    ]);
  };

  it("works while it loads", async () => {
    loadCatalog.mockReturnValue(new Promise(() => {}));
    const user = mount();
    await usesOwnAndCreates(user);
    expect(screen.getByText("Loading the catalog…")).toBeVisible();
    expect(screen.getByRole("button", { name: "Catalog" })).toBeVisible();
  });

  it("works after it fails, and can retry", async () => {
    loadCatalog.mockImplementationOnce(async () => {
      throw new Error("network");
    });
    const user = mount();
    await usesOwnAndCreates(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load the catalog.",
    );
    await user.clear(searchBox());
    await user.type(searchBox(), "leg");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("button", { name: /^Add from catalog Leg/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "From the catalog" }),
    ).toHaveFocus();
  });

  it("works offline, and loads it after reconnecting", async () => {
    onlineManager.setOnline(false);
    const user = mount();
    await usesOwnAndCreates(user);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load the catalog.",
    );
    expect(loadCatalog).not.toHaveBeenCalled();
    await user.clear(searchBox());
    act(() => onlineManager.setOnline(true));
    await screen.findByRole("button", { name: "Catalog (4)" });
  });

  it("hides every trace of it in demo mode", async () => {
    const user = mount(library, { isDemoMode: true });
    expect(screen.queryByText(/catalog/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Show" }),
    ).not.toBeInTheDocument();
    await usesOwnAndCreates(user);
    expect(screen.queryByText(/catalog/i)).not.toBeInTheDocument();
    expect(loadCatalog).not.toHaveBeenCalled();
  });
});

describe("creating an exercise", () => {
  it("offers Create for a partial match but not for a name already used", async () => {
    const user = mount();
    await user.type(searchBox(), "chest press");
    expect(screen.getByRole("button", { name: /^Create/ })).toBeVisible();
    await user.clear(searchBox());
    await user.type(searchBox(), " hammer CHEST press ");
    expect(
      screen.queryByRole("button", { name: /^Create/ }),
    ).not.toBeInTheDocument();
  });

  it("does not offer to create a whitespace-only name", async () => {
    const user = mount([]);
    await user.click(searchBox());
    await user.paste(" \u00a0  ");
    expect(screen.getByText(/haven’t added any exercises/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Create/ }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["ASCII", "x".repeat(256)],
    [
      "Unicode with combining marks and an emoji",
      "e\u0301".repeat(127) + "肩🏋",
    ],
  ])("limits %s names after trimming", async (_alphabet, boundary) => {
    const user = mount([], { isDemoMode: true });
    const search = searchBox();
    await user.click(search);
    await user.paste(`  ${boundary}x  `);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Exercise name must be 256 characters or less.",
    );
    expect(search).toHaveAccessibleDescription(/256 characters/);
    expect(screen.getByRole("button", { name: /^Create/ })).toBeDisabled();
    expect(search).toHaveValue(`  ${boundary}x  `);

    await user.clear(search);
    await user.paste(`  ${boundary}  `);
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: /^Create/ }));
    expect(draft()).toEqual([{ name: boundary, sets: [] }]);
  });
});
