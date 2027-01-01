import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ExercisecatalogEntry } from "@/client";
import { ExerciseDemonstration } from "./exercise-demonstration";

const deadlift: ExercisecatalogEntry = {
  id: "Barbell_Deadlift",
  name: "Deadlift",
  equipment: "barbell",
  primaryMuscles: ["lower back"],
  secondaryMuscles: [],
};
const label = { name: "Exercise demonstration" };

afterEach(() => vi.unstubAllGlobals());

it("hides unsupported IDs even when the name matches", () => {
  render(<ExerciseDemonstration catalog={{ ...deadlift, id: "unknown" }} />);
  expect(screen.queryByRole("button", label)).toBeNull();
});

it("closes the old view and cancels pending work when classification changes", async () => {
  const fetchClip = vi.fn(
    (_url: string, options: RequestInit) =>
      new Promise<Response>((_, reject) => {
        options.signal?.addEventListener("abort", () =>
          reject(new DOMException("Cancelled", "AbortError")),
        );
      }),
  );
  vi.stubGlobal("fetch", fetchClip);
  const { rerender } = render(<ExerciseDemonstration catalog={deadlift} />);
  expect(fetchClip).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", label));
  expect(
    await screen.findByRole("img", { name: "Deadlift movement demonstration" }),
  ).toBeVisible();
  const signal = fetchClip.mock.calls[0]?.[1].signal;
  expect(signal?.aborted).toBe(false);
  rerender(
    <ExerciseDemonstration
      catalog={{
        ...deadlift,
        id: "Romanian_Deadlift",
        name: "Romanian deadlift",
      }}
    />,
  );
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("button", label)).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});
