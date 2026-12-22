import { expect, test, type Locator } from "@playwright/test";

// Locator.press focuses even controls removed from the tab order. Traverse
// instead, bounding the search without fixing the exact number of tab stops.
async function activateByKeyboard(target: Locator) {
  await expect(target).toBeVisible();
  const keyboard = target.page().keyboard;
  for (let step = 0; step < 30; step++) {
    if (await target.evaluate((element) => element === document.activeElement))
      break;
    await keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await keyboard.press("Enter");
}

test("workout landmarks lead to a keyboard-editable Notes dialog with accessible error recovery", async ({
  page,
  browserName,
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

  const create = page.getByRole("link", { name: "New Workout" });
  // Windows WebKit skips native links even on a bare page. Check that the
  // app hasn't excluded this link, then start keyboard navigation from it.
  if (browserName === "webkit" && process.platform === "win32") {
    await expect(create).toHaveJSProperty("tabIndex", 0);
    await create.focus();
  }
  await activateByKeyboard(create);
  const trigger = page.getByRole("button", { name: /^Notes(?: |$)/ });
  await activateByKeyboard(trigger);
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

  const longNote = "🏋".repeat(256);
  await notes.fill(longNote);
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAccessibleName(`Notes ${"🏋".repeat(64)}…`);
  await page.keyboard.press("Enter");
  await expect(notes).toHaveValue(longNote);

  await notes.fill("Easy day");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(notes).toHaveAccessibleDescription("8/256 characters");
  await expect(notes).not.toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAccessibleName("Notes Easy day");
});
