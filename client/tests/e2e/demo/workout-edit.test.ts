import { test, expect } from "@playwright/test";

test.describe("Demo Mode - Workout Edit", () => {
  const lowerBodyWorkout = (page: import("@playwright/test").Page) =>
    page.getByRole("link", { name: /lower body/i }).first();
  const exerciseCards = (page: import("@playwright/test").Page) =>
    page.getByTestId("edit-workout-exercise-card");
  const saveWorkout = (page: import("@playwright/test").Page) =>
    page.getByRole("button", { name: /^save$/i });

  test.beforeEach(async ({ page }) => {
    // Navigate first, then clear localStorage and reload to reinitialize demo data
    await page.goto("/workouts");
    await page.evaluate(() => localStorage.clear());
    await page.reload();

    // Wait for demo data to be initialized and workouts to be visible
    await expect(lowerBodyWorkout(page)).toBeVisible({ timeout: 5000 });
  });

  test("loads an existing workout, saves edits, and shows them after reload", async ({
    page,
  }) => {
    await lowerBodyWorkout(page).click();
    const detailUrl = page.url();
    await page.getByRole("link", { name: /edit/i }).click();

    await expect(page).toHaveURL(/\/workouts\/\d+\/edit$/);
    await expect(exerciseCards(page).first()).toBeVisible();

    const notes = "Updated notes in demo mode";
    await page.getByRole("button", { name: /^notes$/i }).click();
    const notesDialog = page.getByRole("dialog", { name: /^notes$/i });
    await notesDialog.getByRole("textbox", { name: /^notes$/i }).fill(notes);
    await notesDialog
      .getByRole("button", { name: /^close$/i })
      .first()
      .click();

    await saveWorkout(page).click();
    await expect(page).toHaveURL(detailUrl);
    await page.reload();
    await expect(page.getByText(notes, { exact: true })).toBeVisible();
  });

  test("keeps a manually logged treadmill interval after saving and reloading", async ({
    page,
  }) => {
    await lowerBodyWorkout(page).click();
    const detailUrl = page.url();
    await page.getByRole("link", { name: /edit/i }).click();
    await page.getByRole("link", { name: /add exercise/i }).click();
    await page.getByLabel("Search exercises").fill("Treadmill Test");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("button", { name: "Add Interval" }).click();
    await page.getByLabel(/Speed \(mph/).fill("6");
    await page.getByLabel(/Grade \(/).fill("1");
    await page.getByLabel(/Work time/).fill("300");
    await page.getByRole("button", { name: "Save Interval" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await saveWorkout(page).click();
    await expect(page).toHaveURL(detailUrl);
    await page.reload();
    const interval = page
      .getByRole("table", { name: "Treadmill Test sets" })
      .getByRole("row", { name: /6 mph · 1% grade/ });
    await expect(
      interval.getByRole("cell", { name: "5:00 work" }),
    ).toBeVisible();

    await page.getByRole("link", { name: /edit/i }).click();
    await page.getByRole("button", { name: "Edit Treadmill Test" }).click();
    await page.getByRole("button", { name: "Edit set 1" }).click();
    await expect(page.getByLabel(/Speed \(mph/)).toHaveValue("6");
    await expect(page.getByLabel(/Grade \(/)).toHaveValue("1");
    await expect(page.getByLabel(/Work time/)).toHaveValue("300");
  });

  test("should add exercise to workout", async ({ page }) => {
    await lowerBodyWorkout(page).click();
    await page.getByRole("link", { name: /edit/i }).click();

    // Wait for exercises to load
    await expect(exerciseCards(page).first()).toBeVisible();

    const initialExerciseCount = await exerciseCards(page).count();

    await page.getByRole("link", { name: /add exercise/i }).click();

    // Add an exercise that doesn't exist in workout 3 (which has Barbell Squat, Deadlift, Pull-ups)
    await page.getByText("Bench Press").click();

    await page.getByRole("button", { name: /add set/i }).click();

    // Wait for the dialog to be visible
    await expect(page.getByRole("dialog")).toBeVisible();

    const weightInput = page.getByRole("spinbutton").first();
    const repsInput = page.getByRole("spinbutton").nth(1);

    await weightInput.fill("185");
    await repsInput.fill("5");

    await page.getByRole("button", { name: /save set/i }).click();

    await page.getByRole("button", { name: /back/i }).click();

    await saveWorkout(page).click();
    await page.waitForURL("/workouts/**", { timeout: 5000 });

    await page.getByRole("link", { name: /edit/i }).click();

    // Wait for exercises to load after navigation
    await expect(exerciseCards(page).first()).toBeVisible();

    await expect(exerciseCards(page)).toHaveCount(initialExerciseCount + 1);
  });

  test("should remove exercise from workout", async ({ page }) => {
    await lowerBodyWorkout(page).click();
    await page.getByRole("link", { name: /edit/i }).click();

    // Wait for exercises to load
    await expect(exerciseCards(page).first()).toBeVisible();

    const initialExerciseCount = await exerciseCards(page).count();

    const deleteButton = page
      .getByRole("button", {
        name: /delete|remove/i,
      })
      .first();
    await expect(deleteButton).toBeVisible();
    await deleteButton.click();

    // Wait for the exercise to be removed from the DOM
    await expect(exerciseCards(page)).toHaveCount(initialExerciseCount - 1);

    await saveWorkout(page).click();
    await page.waitForURL("/workouts/**", { timeout: 5000 });

    await page.getByRole("link", { name: /edit/i }).click();

    // Wait for exercises to load after navigation
    await expect(exerciseCards(page).first()).toBeVisible();

    await expect(exerciseCards(page)).toHaveCount(initialExerciseCount - 1);
  });
});
