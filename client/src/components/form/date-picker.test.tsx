import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAppForm } from "@/hooks/form";
// Load the lazy field before the first timed assertion.
import "./date-picker";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

// Demo mode's starter workouts are saved as a day without a time.
it("keeps a day saved without a time when it is picked again", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  const day = "2026-03-09";
  const submitted = vi.fn();
  function Form() {
    const form = useAppForm({
      defaultValues: { date: day },
      onSubmit: ({ value }) => submitted(value),
    });
    return (
      <>
        <form.AppField name="date">
          {(field) => <field.DatePicker originalDate={day} />}
        </form.AppField>
        <button onClick={() => void form.handleSubmit()}>Save</button>
      </>
    );
  }
  render(<Form />);

  fireEvent.click(await screen.findByText("March 9th, 2026"));
  fireEvent.click(
    await screen.findByRole("button", { name: /Monday, March 9th, 2026/ }),
  );
  fireEvent.click(screen.getByText("Save"));

  await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce());
  expect(submitted.mock.calls[0]?.[0].date).toBe(day);
});
