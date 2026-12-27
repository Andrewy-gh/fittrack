import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExercisecatalogEntry } from "@/client";
import { ExerciseClassification } from "./exercise-classification";
import { ExerciseCatalogPicker } from "./exercise-catalog-picker";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  detail: vi.fn(),
  summary: vi.fn(),
}));
vi.mock("@/client/@tanstack/react-query.gen", () => ({
  getExerciseCatalogQueryOptions: () => ({
    queryKey: ["catalog"],
    queryFn: mocks.load,
  }),
  putExercisesByIdCatalogMutation: () => ({ mutationFn: mocks.save }),
  getExercisesByIdQueryKey: () => ["detail"],
}));

const pushups: ExercisecatalogEntry = {
  id: "Pushups",
  name: "Pushups",
  equipment: "body only",
  primaryMuscles: ["chest"],
  secondaryMuscles: ["shoulders", "triceps"],
};
const curls: ExercisecatalogEntry = {
  id: "Barbell_Curl",
  name: "Barbell Curl",
  equipment: "barbell",
  primaryMuscles: ["biceps"],
  secondaryMuscles: ["forearms"],
};
let saved: ExercisecatalogEntry | undefined;
function Harness() {
  const { data } = useQuery({
    queryKey: ["detail"],
    queryFn: mocks.detail,
  });
  const muscleSummary = useQuery({
    queryKey: ["muscle-contributions", "owner"],
    queryFn: mocks.summary,
    staleTime: 60_000,
  });
  return (
    <>
      <p>Summary: {muscleSummary.data}</p>
      <h1>My custom exercise</h1>
      <ExerciseClassification
        exerciseId={42}
        catalog={data?.exercise.catalog}
      />
    </>
  );
}
function mount(component = <Harness />) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{component}</QueryClientProvider>,
  );
}
beforeEach(() => {
  saved = undefined;
  mocks.detail.mockReset().mockImplementation(() => ({
    exercise: { catalog: saved, name: "My custom exercise" },
    sets: [],
  }));
  mocks.summary
    .mockReset()
    .mockImplementation(() => saved?.name ?? "Unclassified");
  mocks.load.mockReset().mockResolvedValue([pushups, curls]);
  mocks.save
    .mockReset()
    .mockImplementation(async ({ body }: { body: { catalog_id: string } }) => {
      saved = [pushups, curls].find((entry) => entry.id === body.catalog_id);
    });
});
describe("exercise classification", () => {
  it("classifies, changes and clears while keeping the custom name", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Classify exercise" }));
    await screen.findByRole("button", { name: "Pushups" });
    fireEvent.change(screen.getByLabelText("Search catalog"), {
      target: { value: "chest" },
    });
    expect(
      screen.queryByRole("button", { name: "Barbell Curl" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pushups" }));
    await screen.findByRole("button", { name: "Change classification" });
    expect(await screen.findByText("Summary: Pushups")).toBeVisible();
    expect(mocks.save).toHaveBeenLastCalledWith(
      { path: { id: 42 }, body: { catalog_id: "Pushups" } },
      expect.anything(),
    );
    expect(screen.getByText("Equipment: body only")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "My custom exercise" }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Change classification" }),
    );
    fireEvent.change(screen.getByLabelText("Search catalog"), {
      target: { value: "barbell" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Barbell Curl" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Equipment: barbell")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await screen.findByText("Unclassified");
    expect(await screen.findByText("Summary: Unclassified")).toBeVisible();
    expect(mocks.save).toHaveBeenLastCalledWith(
      { path: { id: 42 }, body: { catalog_id: "" } },
      expect.anything(),
    );
  });
  it("refreshes detail while the independent summary is slow and waits before closing", async () => {
    mount();
    await screen.findByText("Summary: Unclassified");
    let finishSummary: (value: string) => void = () => {};
    mocks.summary.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishSummary = resolve;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Classify exercise" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pushups" }));
    await screen.findByText("Equipment: body only");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Saving classification",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    finishSummary("Pushups");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(await screen.findByText("Summary: Pushups")).toBeVisible();
  });
  it("replaces and clears the saved classification even if the detail refresh fails", async () => {
    saved = pushups;
    mount();
    await screen.findByText("Equipment: body only");
    mocks.detail.mockRejectedValue(new Error("refresh failed"));
    fireEvent.click(
      screen.getByRole("button", { name: "Change classification" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Barbell Curl" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Equipment: barbell")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await screen.findByText("Unclassified");
    expect(mocks.detail).toHaveBeenCalledTimes(3);
  });
  it("shows failed saves and keeps the previous classification", async () => {
    saved = pushups;
    mocks.save.mockRejectedValue(new Error("network"));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
    await screen.findByRole("alert");
    expect(screen.getByText("Equipment: body only")).toBeInTheDocument();
  });
  it("supports retry and an empty search without guessing a match", async () => {
    mocks.load.mockRejectedValueOnce(new Error("network"));
    const select = vi.fn();
    mount(<ExerciseCatalogPicker onSelect={select} />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "Pushups" });
    fireEvent.change(screen.getByLabelText("Search catalog"), {
      target: { value: "mystery movement" },
    });
    expect(screen.getByText(/No catalog matches/)).toBeInTheDocument();
    expect(select).not.toHaveBeenCalled();
  });
});
