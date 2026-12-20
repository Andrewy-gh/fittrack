import { expect, test } from "@playwright/test";

test("workout landmarks lead to a keyboard-editable Notes dialog with accessible error recovery", async ({
  page,
}) => {
  await page.goto("/workouts");
  await expect(page.getByRole("main")).toMatchAriaSnapshot(`
    - main:
      - heading "Workouts" [level=1]
      - link "New Workout"
      - region "Recent Workouts":
        - heading "Recent Workouts" [level=2]
        - combobox "Focus Area"
  `);

  await page.getByRole("link", { name: "New Workout" }).press("Enter");
  const trigger = page.getByRole("button", { name: "Notes", exact: true });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Notes" });
  await expect(dialog).toMatchAriaSnapshot(`
    - dialog "Notes":
      - heading "Notes"
      - textbox "Notes"
      - button "Close"
  `);
  const notes = dialog.getByRole("textbox", { name: "Notes" });
  await expect(notes).toBeFocused();
  await notes.fill("x".repeat(257));
  const error = "Notes must be 256 characters or less.";
  await expect(dialog.getByRole("alert")).toHaveText(error);
  await expect(notes).toHaveAccessibleDescription(error);
  await expect(notes).toHaveAttribute("aria-invalid", "true");

  await notes.fill("Easy day");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(notes).toHaveAccessibleDescription("8/256 characters");
  await expect(notes).not.toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Easy day");
});
