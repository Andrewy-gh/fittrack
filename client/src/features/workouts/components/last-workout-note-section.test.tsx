import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { createWorkout } from "@/lib/demo-data/storage";
import { getDemoNewWorkoutContextQueryOptions } from "@/lib/demo-data/query-options";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LastWorkoutNoteSection } from "./last-workout-note-section";

describe("LastWorkoutNoteSection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    localStorage.clear();
  });
  it("reveals a Los Angeles calendar note on its selected day in Honolulu", async () => {
    vi.stubEnv("TZ", "Pacific/Honolulu");
    localStorage.clear();
    const date = "2026-11-22T08:00:00Z";
    expect(new Date(date).getDate()).toBe(21);
    createWorkout({
      date,
      dateIntent: { kind: "calendar", date: "2026-11-22" },
      notes: "Felt better after the second warm-up set.",
      exercises: [],
    });
    const { latestWorkoutNote } = await new QueryClient().fetchQuery(
      getDemoNewWorkoutContextQueryOptions(),
    );
    if (!latestWorkoutNote) throw new Error("Expected latest workout note");
    render(<LastWorkoutNoteSection workoutNote={latestWorkoutNote} />);

    expect(
      screen.getByRole("button", { name: /show last workout note/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Felt better after the second warm-up set."),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /show last workout note/i }),
    );

    expect(
      screen.getByRole("button", { name: /hide last workout note/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Felt better after the second warm-up set."),
    ).toBeInTheDocument();
    expect(screen.getByText("Sun 11/22/2026")).toBeVisible();
    expect(screen.getByText("Last Workout Note")).toBeInTheDocument();
  });

  it("renders nothing when the note is blank", () => {
    const { container } = render(
      <LastWorkoutNoteSection
        workoutNote={{
          note: "   ",
          workoutId: 1,
          date: "2026-11-22T08:00:00Z",
        }}
      />,
    );

    expect(container.firstChild).toBeNull();
  });
});
