import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useAppForm } from "@/hooks/form";
import { AddSetDialog } from "../add-set-dialog";

type SetValue = {
  weight: number;
  reps: number;
  setType: "warmup" | "working";
};

function AddSetDialogHarness({
  initialSet,
  onClose = vi.fn(),
  onDiscardInvalidSet = vi.fn(),
  onRemoveSet = vi.fn(),
  onSaveSet = vi.fn(),
}: {
  initialSet: SetValue;
  onClose?: () => void;
  onDiscardInvalidSet?: () => void;
  onRemoveSet?: () => void;
  onSaveSet?: () => void;
}) {
  const form = useAppForm({
    defaultValues: {
      date: "2026-03-24T10:30:00.000Z",
      notes: "",
      workoutFocus: "",
      exercises: [
        {
          name: "Bench Press",
          sets: [initialSet],
        },
      ],
    },
    onSubmit: async () => undefined,
  });

  return (
    <AddSetDialog
      kind="new"
      form={form as any}
      exerciseIndex={0}
      setIndex={0}
      onClose={onClose}
      onDiscardInvalidSet={onDiscardInvalidSet}
      onRemoveSet={onRemoveSet}
      onSaveSet={onSaveSet}
    />
  );
}

describe("AddSetDialog", () => {
  it("asks for number keypads and links the reps error to its field", async () => {
    const user = userEvent.setup();
    render(
      <AddSetDialogHarness
        initialSet={{ weight: 0, reps: 8, setType: "working" }}
      />,
    );

    expect(await screen.findByLabelText("Weight")).toHaveAttribute(
      "inputmode",
      "decimal",
    );
    const reps = screen.getByLabelText("Reps");
    expect(reps).toHaveAttribute("inputmode", "numeric");
    expect(reps).not.toHaveAccessibleDescription();

    await user.clear(reps);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Reps must be at least 1",
    );
    expect(reps).toHaveAccessibleDescription("Reps must be at least 1");
  });

  it("shows reps errors only after editing and only enables save for valid reps", async () => {
    const user = userEvent.setup();
    const onSaveSet = vi.fn();

    render(
      <AddSetDialogHarness
        initialSet={{ weight: 0, reps: 0, setType: "working" }}
        onSaveSet={onSaveSet}
      />,
    );

    const saveButton = await screen.findByRole("button", { name: "Save Set" });
    const repsInput = screen.getByRole("spinbutton", { name: "Reps" });
    expect(repsInput).not.toBeInvalid();
    expect(
      screen.queryByText("Reps must be at least 1"),
    ).not.toBeInTheDocument();
    expect(saveButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    await user.type(repsInput, "0");
    expect(await screen.findByText("Reps must be at least 1")).toBeVisible();
    expect(repsInput).toBeInvalid();
    expect(saveButton).toBeDisabled();

    await user.type(repsInput, "8");

    await waitFor(() => {
      expect(
        screen.queryByText("Reps must be at least 1"),
      ).not.toBeInTheDocument();
    });
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);

    expect(onSaveSet).toHaveBeenCalledTimes(1);
  });

  it("dismisses an empty set by discarding it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDiscardInvalidSet = vi.fn();
    const onRemoveSet = vi.fn();

    render(
      <AddSetDialogHarness
        initialSet={{ weight: 0, reps: 0, setType: "working" }}
        onClose={onClose}
        onDiscardInvalidSet={onDiscardInvalidSet}
        onRemoveSet={onRemoveSet}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Close" }));

    expect(onDiscardInvalidSet).toHaveBeenCalledTimes(1);
    expect(onRemoveSet).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("dismisses a weight-only invalid set by discarding it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDiscardInvalidSet = vi.fn();
    const onRemoveSet = vi.fn();

    render(
      <AddSetDialogHarness
        initialSet={{ weight: 135, reps: 0, setType: "working" }}
        onClose={onClose}
        onDiscardInvalidSet={onDiscardInvalidSet}
        onRemoveSet={onRemoveSet}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Close" }));

    expect(onDiscardInvalidSet).toHaveBeenCalledTimes(1);
    expect(onRemoveSet).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("dismisses a populated set without removing it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDiscardInvalidSet = vi.fn();
    const onRemoveSet = vi.fn();

    render(
      <AddSetDialogHarness
        initialSet={{ weight: 135, reps: 5, setType: "working" }}
        onClose={onClose}
        onDiscardInvalidSet={onDiscardInvalidSet}
        onRemoveSet={onRemoveSet}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Remove Set" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDiscardInvalidSet).not.toHaveBeenCalled();
    expect(onRemoveSet).not.toHaveBeenCalled();
  });
});
