import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExerciseGoalsCard } from "./exercise-goals-card";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ExerciseGoalsCard", () => {
  it("retains the draft and explains how to retry a denied save", () => {
    render(
      <ExerciseGoalsCard
        scope={{ kind: "account", id: "a" }}
        exerciseId={1}
        exerciseName="Bench"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.change(screen.getByLabelText("Target Weight (lb)"), {
      target: { value: "42" },
    });
    const denied = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("denied", "QuotaExceededError");
      });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Target Weight (lb)")).toHaveValue("42");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Allow site storage or free device space",
    );
    denied.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("42 lb")).toBeInTheDocument();
  });

  it("identifies an invalid field and returns focus to the opener", async () => {
    render(
      <ExerciseGoalsCard
        scope={{ kind: "account", id: "a" }}
        exerciseId={1}
        exerciseName="Bench"
      />,
    );
    const opener = screen.getByRole("button", { name: "Set" });
    fireEvent.click(opener);
    fireEvent.change(screen.getByLabelText("Target Reps"), {
      target: { value: "2.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Target Reps")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Target Reps")).toHaveAccessibleDescription(
      "Enter a non-negative whole number of reps.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(opener).toHaveFocus());
  });
  it("keeps a goal private across an account switch and discards the open editor", () => {
    localStorage.setItem(
      "fittrack-exercise-goals-v1",
      '{"id:1":{"targetWeight":999}}',
    );
    const view = render(
      <ExerciseGoalsCard
        scope={{ kind: "account", id: "a" }}
        exerciseId={1}
        exerciseName="Bench"
      />,
    );
    expect(screen.getByText("No goal set")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    fireEvent.change(screen.getByLabelText("Weight unit"), {
      target: { value: "kg" },
    });
    fireEvent.change(screen.getByLabelText("Target Weight (kg)"), {
      target: { value: "100.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("100.00 kg")).toBeTruthy();
    view.unmount();
    const reopened = render(
      <ExerciseGoalsCard
        scope={{ kind: "account", id: "a" }}
        exerciseId={1}
        exerciseName="Bench"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Target Weight (kg)")).toHaveValue("100.00");
    reopened.rerender(
      <ExerciseGoalsCard
        scope={{ kind: "account", id: "b" }}
        exerciseId={1}
        exerciseName="Bench"
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("No goal set")).toBeTruthy();
    expect(screen.queryByText("100.00 kg")).toBeNull();
    reopened.rerender(
      <ExerciseGoalsCard
        scope={{ kind: "account", id: "a" }}
        exerciseId={1}
        exerciseName="Bench"
      />,
    );
    expect(screen.getByText("100.00 kg")).toBeTruthy();
    expect(localStorage.getItem("fittrack-exercise-goals-v1")).toBe(
      '{"id:1":{"targetWeight":999}}',
    );
  });
});
