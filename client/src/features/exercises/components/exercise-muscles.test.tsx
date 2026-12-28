import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExercisecatalogEntry,
  ExerciseMuscles as Muscles,
} from "@/client";
import { getExercisesByIdQueryKey } from "@/client/@tanstack/react-query.gen";
import { client } from "@/client/client.gen";
import { ExerciseMuscles } from "./exercise-muscles";

const originalConfig = client.getConfig();
const detailKey = () => getExercisesByIdQueryKey({ path: { id: 42 } });
const mocks = {
  save: vi.fn<(body: Muscles) => Promise<void>>(),
  detail: vi.fn(),
  desktop: true,
};

const squat: ExercisecatalogEntry = {
  id: "Barbell_Full_Squat",
  name: "Barbell Full Squat",
  equipment: "barbell",
  primaryMuscles: ["quadriceps"],
  secondaryMuscles: ["glutes", "hamstrings"],
};
let saved: Muscles | undefined;
let catalog: ExercisecatalogEntry | undefined;

function Harness() {
  const { data } = useQuery({ queryKey: detailKey(), queryFn: mocks.detail });
  return data ? (
    <ExerciseMuscles
      exerciseId={42}
      exerciseName="My squat"
      catalog={data.exercise.catalog}
      muscles={data.exercise.muscles}
    />
  ) : null;
}
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const openPicker = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const lastBody = () => mocks.save.mock.lastCall?.[0];

beforeEach(() => {
  saved = undefined;
  catalog = undefined;
  mocks.desktop = true;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 768px)" && mocks.desktop,
    addEventListener() {},
    removeEventListener() {},
  }));
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (request) => {
      if (!(request instanceof Request) || request.method !== "PUT") {
        throw new Error("Expected a muscle update request");
      }
      await mocks.save(await request.json());
      return new Response(null, { status: 204 });
    },
  });
  mocks.detail.mockReset().mockImplementation(async () => ({
    exercise: { catalog, muscles: saved },
  }));
  mocks.save.mockReset().mockImplementation(async (body) => {
    saved = body.primary.length ? body : undefined;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  client.setConfig(originalConfig);
});

describe("exercise muscles", () => {
  it("uses the filled button foreground for desktop Save", async () => {
    mount();
    await openPicker("Choose muscles");
    press("Chest");

    const save = button("Save");
    expect(save).toBeEnabled();
    expect(save).toHaveClass("bg-primary", "text-primary-foreground");
    expect(save).not.toHaveClass("max-md:text-primary");
    expect(save).not.toHaveClass("dark:max-md:text-brand-accent");
    expect(save).not.toHaveClass("text-primary");
  });

  it.each([true, false])(
    "saves several primaries and a secondary (desktop: %s)",
    async (desktop) => {
      mocks.desktop = desktop;
      mount();
      await openPicker("Choose muscles");
      expect(button("Save")).toBeDisabled();
      press("Quadriceps");
      press("Glutes");
      press("Secondary (0)");
      press("Hamstrings");
      expect(button("Primary (2)")).toBeVisible();
      press("Save");
      expect(await screen.findByText("Chosen by you")).toBeInTheDocument();
      expect(lastBody()).toEqual({
        primary: ["glutes", "quadriceps"],
        secondary: ["hamstrings"],
      });
      expect(screen.getByText("Primary: Glutes, quadriceps")).toBeVisible();
      // The drawer's exit animation never ends here. The browser test covers it.
      if (!desktop) return;
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(button("Edit muscles")).toHaveFocus();
    },
  );

  it("moves a muscle between roles, removes it, and needs a primary", async () => {
    mount();
    await openPicker("Choose muscles");
    press("Glutes");
    press("Secondary (0)");
    // The other role's muscle stays marked but is not pressed for this role.
    expect(button("Glutes, primary")).toHaveAttribute("aria-pressed", "false");
    press("Glutes, primary");
    expect(button("Glutes, secondary")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Choose a primary muscle to save.",
    );
    expect(button("Save")).toBeDisabled();
    press("Primary (0)");
    press("Glutes, secondary");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Glutes moved to primary.",
    );
    expect(button("Save")).toBeEnabled();
    press("Glutes, primary");
    expect(button("Glutes")).toHaveAttribute("aria-pressed", "false");
  });

  it("starts from the catalog, replaces it, and resets to it", async () => {
    catalog = squat;
    mount();
    expect(
      await screen.findByText("From the catalog: Barbell Full Squat"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
    await openPicker("Edit muscles");
    press("Glutes, secondary");
    press("Save");
    expect(await screen.findByText("Chosen by you")).toBeInTheDocument();
    expect(lastBody()).toEqual({
      primary: ["glutes", "quadriceps"],
      secondary: ["hamstrings"],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const reset = button("Reset to catalog");
    reset.focus();
    fireEvent.click(reset);
    expect(await screen.findByText(/From the catalog/)).toBeVisible();
    expect(lastBody()).toEqual({ primary: [], secondary: [] });
    await waitFor(() =>
      expect(document.activeElement).toBe(button("Edit muscles")),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Muscles reset to the catalog.",
    );
  });

  it("returns focus and announces when muscles are cleared", async () => {
    saved = { primary: ["glutes"], secondary: [] };
    mount();
    const clear = await screen.findByRole("button", { name: "Clear muscles" });
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    clear.focus();
    fireEvent.click(clear);
    const trigger = await screen.findByRole("button", {
      name: "Choose muscles",
    });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(status).toHaveTextContent("Muscles cleared.");
  });

  it("keeps following the catalog when the saved choice matches it", async () => {
    catalog = squat;
    mount();
    await openPicker("Edit muscles");
    press("Save");
    await waitFor(() =>
      expect(lastBody()).toEqual({ primary: [], secondary: [] }),
    );
  });

  it("locks the picker while a save is running", async () => {
    let finish = () => {};
    mocks.save.mockImplementation(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    mount();
    await openPicker("Choose muscles");
    press("Glutes");
    press("Save");
    await waitFor(() => expect(button("Hamstrings")).toBeDisabled());
    expect(button("Secondary (0)")).toBeDisabled();
    saved = { primary: ["glutes"], secondary: [] };
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(button("Edit muscles")).toHaveFocus();
  });

  it("does not open the picker while a reset is running", async () => {
    catalog = squat;
    saved = { primary: ["glutes"], secondary: [] };
    mocks.save.mockImplementation(() => new Promise(() => {}));
    mount();
    await openPicker("Reset to catalog");
    await waitFor(() => expect(button("Edit muscles")).toBeDisabled());
  });

  it("discards a cancelled draft", async () => {
    mount();
    await openPicker("Choose muscles");
    press("Chest");
    press("Cancel");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openPicker("Choose muscles");
    expect(button("Chest")).toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("keeps the draft when a save fails", async () => {
    mocks.save.mockRejectedValue(new Error("network"));
    mount();
    await openPicker("Choose muscles");
    press("Chest");
    press("Save");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not save muscles. Please try again.",
    );
    expect(button("Chest, primary")).toBeInTheDocument();
  });

  it("shows the saved choice even if the refresh fails", async () => {
    mount();
    await openPicker("Choose muscles");
    mocks.detail.mockRejectedValue(new Error("refresh failed"));
    press("Chest");
    press("Save");
    expect(await screen.findByText("Primary: Chest")).toBeInTheDocument();
  });
});
