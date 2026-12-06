import { test, expect } from "@playwright/test";

test.describe("Demo Mode - Workout Create", () => {
  const lowerBodyWorkout = (page: import("@playwright/test").Page) =>
    page.getByRole("link", { name: /lower body/i }).first();
  const exerciseCards = (page: import("@playwright/test").Page) =>
    page.getByTestId("new-workout-exercise-card");
  const addExercise = (page: import("@playwright/test").Page) =>
    page.getByRole("link", { name: /add exercise/i });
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

  test("should navigate to new workout page", async ({ page }) => {
    await page.getByRole("link", { name: /new workout/i }).click();

    await expect(page).toHaveURL(/\/workouts\/new/);

    await expect(page.getByRole("button", { name: /^save$/i })).toBeVisible();
  });

  test("should display empty workout form on new page", async ({ page }) => {
    await page.getByRole("link", { name: /new workout/i }).click();

    await expect(saveWorkout(page)).toBeVisible();
    await expect(addExercise(page)).toBeVisible();
    await expect(page.getByRole("button", { name: /clear/i })).toBeVisible();

    await expect(exerciseCards(page)).toHaveCount(0);
  });

  test("creates and persists a workout with multiple exercises and sets", async ({
    page,
  }) => {
    await page.getByRole("link", { name: /new workout/i }).click();

    for (const exercise of [
      {
        name: "Bench Press",
        sets: [
          { weight: "135", reps: "10" },
          { weight: "155", reps: "8" },
        ],
      },
      { name: "Barbell Squat", sets: [{ weight: "185", reps: "5" }] },
    ]) {
      await addExercise(page).click();
      await page
        .getByRole("button", { name: exercise.name, exact: true })
        .click();
      for (const { weight, reps } of exercise.sets) {
        await page.getByRole("button", { name: /add set/i }).click();
        const dialog = page.getByRole("dialog", { name: /add set/i });
        await dialog.getByRole("spinbutton").first().fill(weight);
        await dialog.getByRole("spinbutton").nth(1).fill(reps);
        await dialog.getByRole("button", { name: /save set/i }).click();
      }
      await page.getByRole("button", { name: /back/i }).click();
    }

    await expect(exerciseCards(page)).toHaveCount(2);
    await saveWorkout(page).click();
    await expect(exerciseCards(page)).toHaveCount(0);

    await page.goto("/workouts");
    const savedWorkouts = page.getByTestId("workout-card");
    await expect(savedWorkouts).toHaveCount(4);
    await savedWorkouts.first().click();

    const bench = page.getByTestId("workout-detail-exercise-card").filter({
      has: page.getByRole("link", { name: "Bench Press", exact: true }),
    });
    await expect(bench.getByText("135 lbs", { exact: true })).toBeVisible();
    await expect(bench.getByText("155 lbs", { exact: true })).toBeVisible();

    const squat = page.getByTestId("workout-detail-exercise-card").filter({
      has: page.getByRole("link", { name: "Barbell Squat", exact: true }),
    });
    await expect(squat.getByText("185 lbs", { exact: true })).toBeVisible();
  });

  test("should add workout with notes and focus", async ({ page }) => {
    await page.getByRole("link", { name: /new workout/i }).click();

    await page.getByRole("button", { name: /^notes$/i }).click();

    await expect(page.getByRole("dialog")).toBeVisible();

    const notesDialog = page.getByRole("dialog", { name: /^notes$/i });
    const notesTextarea = notesDialog.getByRole("textbox", {
      name: /^notes$/i,
    });
    await notesTextarea.fill("Great workout today!");

    await notesDialog
      .getByRole("button", { name: /^close$/i })
      .first()
      .click();

    await page.getByRole("link", { name: /add exercise/i }).click();
    await page.getByText("Bench Press", { exact: true }).click();
    await page.getByRole("button", { name: /add set/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();

    const weightInput = page.getByRole("spinbutton").first();
    const repsInput = page.getByRole("spinbutton").nth(1);
    await weightInput.fill("135");
    await repsInput.fill("10");
    await page.getByRole("button", { name: /save set/i }).click();
    await page.getByRole("button", { name: /back/i }).click();

    await saveWorkout(page).click();

    // Wait for form to reset
    await page.waitForTimeout(500);

    expect(page.url()).toContain("/new");
    await expect(exerciseCards(page)).toHaveCount(0);
  });

  test("restores exercise detail on refresh and returns to the draft on Back", async ({
    page,
  }) => {
    await page.getByRole("link", { name: /new workout/i }).click();
    await addExercise(page).click();
    await page
      .getByRole("button", { name: "Bench Press", exact: true })
      .click();
    await page.getByRole("button", { name: /add set/i }).click();
    const dialog = page.getByRole("dialog", { name: /add set/i });
    await dialog.getByRole("spinbutton").first().fill("135");
    await dialog.getByRole("spinbutton").nth(1).fill("10");
    await dialog.getByRole("button", { name: /save set/i }).click();
    await page.getByRole("button", { name: /back/i }).click();

    await page.getByRole("button", { name: "Edit Bench Press" }).click();
    await expect(page).toHaveURL(/exerciseIndex=0/);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Bench Press", exact: true }),
    ).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/workouts\/new$/);
    await expect(
      page.getByRole("button", { name: "Edit Bench Press" }),
    ).toBeVisible();
  });

  test("falls back to the workout form for an invalid exercise index", async ({
    page,
  }) => {
    await page.goto("/workouts/new?exerciseIndex=999");

    await expect(page).toHaveURL(/\/workouts\/new$/);
    await expect(
      page.getByRole("heading", { name: /today's training/i }),
    ).toBeVisible();
  });
});
