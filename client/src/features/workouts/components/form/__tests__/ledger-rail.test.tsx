import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { maxSeconds } from "@/features/workouts/utils/timing";
import { LedgerRail } from "../ledger-rail";

function renderRail(openSeconds: number) {
  const change = vi.fn();
  render(
    <LedgerRail
      timer={{
        clock: {
          origin: Date.now() - openSeconds * 1000,
          phase: { type: "ready" },
        },
        change,
        generatedWorkout: false,
        hasTimedSets: false,
        reset: vi.fn(),
        saving: false,
      }}
      exercises={[
        {
          name: "Bench Press",
          sets: [
            { reps: 5, setType: "working", weight: 135 },
            { reps: 5, setType: "working", weight: 135 },
          ],
        },
      ]}
      index={0}
      editSet={vi.fn()}
    />,
  );
  return change;
}

it("starts a later set while the workout is within seven days", async () => {
  const change = renderRail(60);

  await userEvent.click(screen.getByRole("button", { name: "Time set 2" }));

  expect(change).toHaveBeenCalledWith(
    expect.objectContaining({
      phase: expect.objectContaining({ type: "active", index: 1 }),
    }),
  );
});

it("does not offer to time a later set after seven days", async () => {
  const change = renderRail(maxSeconds + 90);

  expect(screen.getByRole("alert")).toHaveTextContent("over seven days");
  const button = screen.getByRole("button", { name: "Time set 2" });
  expect(button).toBeDisabled();
  await userEvent.click(button);
  expect(change).not.toHaveBeenCalled();
});
