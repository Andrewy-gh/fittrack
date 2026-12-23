import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useAppForm } from "@/hooks/form";
import { ExerciseSets } from "../exercise-screen";

type SetValue = {
  weight: number;
  reps: number;
  setType: "warmup" | "working";
};

function ExerciseSetsHarness({
  initialSets,
  name = "Bench Press",
}: {
  initialSets: SetValue[];
  name?: string;
}) {
  const form = useAppForm({
    defaultValues: {
      date: "2026-03-24T10:30:00.000Z",
      notes: "",
      workoutFocus: "",
      exercises: [
        {
          name,
          sets: initialSets,
        },
      ],
    },
    onSubmit: async () => undefined,
  });

  return (
    <ExerciseSets
      form={form as any}
      exerciseIndex={0}
    />
  );
}

describe("ExerciseSets repeat button", () => {
  it("appends a copy of the last logged set", async () => {
    const user = userEvent.setup();

    render(
      <ExerciseSetsHarness
        initialSets={[
          { weight: 95, reps: 10, setType: "warmup" },
          { weight: 135, reps: 5, setType: "working" },
        ]}
      />,
    );

    expect(screen.getAllByTestId("exercise-card")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Repeat last set" }));

    const cards = screen.getAllByTestId("exercise-card");
    expect(cards).toHaveLength(3);
    expect(cards[2]).toHaveTextContent("135 lb × 5");
    expect(cards[2]).toHaveTextContent("working");
  });

  it("hides the repeat button when there is no logged set to copy", () => {
    render(<ExerciseSetsHarness initialSets={[]} />);

    expect(
      screen.queryByRole("button", { name: "Repeat last set" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add Set/ })).toBeInTheDocument();
  });

  it("ignores a blank placeholder set when picking what to repeat", async () => {
    const user = userEvent.setup();

    render(
      <ExerciseSetsHarness
        initialSets={[
          { weight: 185, reps: 3, setType: "working" },
          { weight: 0, reps: 0, setType: "working" },
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Repeat last set" }));

    const cards = screen.getAllByTestId("exercise-card");
    expect(cards[cards.length - 1]).toHaveTextContent("185 lb × 3");
  });
});

describe("ExerciseSets in an existing workout", () => {
  it("opens timed strength entry with reps and work time for a lift", async () => {
    const user = userEvent.setup();
    render(<ExerciseSetsHarness initialSets={[]} />);
    await user.click(screen.getByRole("button", { name: "Add Timed Set" }));
    await user.type(screen.getByLabelText("Reps"), "6");
    await user.type(screen.getByLabelText(/Work time/), "45");
    await user.click(screen.getByRole("button", { name: "Save Set" }));
    expect(
      screen.getByRole("button", { name: "Edit set 1" }),
    ).toHaveTextContent("0:45 work");
  });

  it("logs treadmill intervals manually and reuses measurements without copying time", async () => {
    const user = userEvent.setup();
    render(
      <ExerciseSetsHarness
        name="Treadmill"
        initialSets={[]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add Interval" }));
    await user.type(screen.getByLabelText(/Speed \(mph/), "6");
    await user.type(screen.getByLabelText(/Work time/), "300");
    await user.click(screen.getByRole("button", { name: "Save Interval" }));

    expect(
      screen.getByRole("button", { name: "Edit set 1" }),
    ).toHaveTextContent("6 mph · 5:00");

    await user.click(screen.getByRole("button", { name: "Add Interval" }));
    await user.selectOptions(screen.getByRole("combobox"), "lift");
    await user.type(screen.getByLabelText("Reps"), "8");
    await user.type(screen.getByLabelText(/Work time/), "30");
    await user.click(screen.getByRole("button", { name: "Save Set" }));

    await user.click(screen.getByRole("button", { name: "Add Set" }));
    await user.type(await screen.findByLabelText("Reps"), "5");
    await user.click(screen.getByRole("button", { name: "Save Set" }));

    await user.click(screen.getByRole("button", { name: "Add Interval" }));
    expect(screen.getByLabelText(/Speed \(mph/)).toHaveValue(6);
    expect(screen.getByLabelText(/Work time/)).toHaveValue(null);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getAllByRole("button", { name: /Edit set/ })).toHaveLength(3);
  });

  it("restores an existing set when invalid reps are dismissed", async () => {
    const user = userEvent.setup();

    render(
      <ExerciseSetsHarness
        initialSets={[{ weight: 135, reps: 5, setType: "working" }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit set 1" }));
    expect(
      await screen.findByRole("dialog", { name: "Edit Set" }),
    ).toBeVisible();
    const repsInput = await screen.findByLabelText("Reps");
    expect(repsInput).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByLabelText("Weight (lb)")).toHaveAttribute(
      "inputmode",
      "decimal",
    );
    await user.clear(repsInput);
    await user.type(repsInput, "0");
    await user.click(screen.getByRole("button", { name: "Update set" }));
    expect(repsInput).toBeInvalid();
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(
      screen.getByRole("button", { name: "Edit set 1" }),
    ).toHaveTextContent("135 lb × 5");
  });

  it("discards valid edits when an existing set dialog is dismissed", async () => {
    const user = userEvent.setup();

    render(
      <ExerciseSetsHarness
        initialSets={[{ weight: 135, reps: 5, setType: "working" }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit set 1" }));
    const weightInput = await screen.findByLabelText("Weight (lb)");
    const repsInput = screen.getByLabelText("Reps");
    await user.clear(weightInput);
    await user.type(weightInput, "185");
    await user.clear(repsInput);
    await user.type(repsInput, "8");
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(
      screen.getByRole("button", { name: "Edit set 1" }),
    ).toHaveTextContent("135 lb × 5");
  });

  it("removes only a newly added invalid set when dismissed", async () => {
    const user = userEvent.setup();

    render(
      <ExerciseSetsHarness
        initialSets={[{ weight: 135, reps: 5, setType: "working" }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add Set" }));
    expect(
      await screen.findByRole("dialog", { name: "Add Set" }),
    ).toBeVisible();
    const weightInput = await screen.findByLabelText("Weight (lb)");
    await user.clear(weightInput);
    await user.type(weightInput, "185");
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.getAllByRole("button", { name: /Edit set/ })).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Edit set 1" }),
    ).toHaveTextContent("135 lb × 5");
  });

  it("removes a newly added valid set when dismissed", async () => {
    const user = userEvent.setup();

    render(<ExerciseSetsHarness initialSets={[]} />);

    await user.click(screen.getByRole("button", { name: "Add Set" }));
    const weightInput = await screen.findByLabelText("Weight (lb)");
    const repsInput = screen.getByLabelText("Reps");
    await user.clear(weightInput);
    await user.type(weightInput, "185");
    await user.clear(repsInput);
    await user.type(repsInput, "5");
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(
      screen.queryByRole("button", { name: /Edit set/ }),
    ).not.toBeInTheDocument();
  });

  it("still removes an existing valid set through Remove Set", async () => {
    const user = userEvent.setup();

    render(
      <ExerciseSetsHarness
        initialSets={[{ weight: 135, reps: 5, setType: "working" }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Edit set 1" }));
    await user.click(await screen.findByRole("button", { name: "Remove Set" }));

    expect(
      screen.queryByRole("button", { name: "Edit set 1" }),
    ).not.toBeInTheDocument();
  });
});
