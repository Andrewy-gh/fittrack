import { test, expect } from "@playwright/test";

test.describe("Demo Mode - Workout Detail", () => {
  const lowerBodyWorkout = (page: import("@playwright/test").Page) =>
    page.getByRole("link", { name: /lower body/i }).first();

  test.beforeEach(async ({ page }) => {
    await page.goto("/workouts");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // The route seeds demo storage after the document load event.
    await expect(lowerBodyWorkout(page)).toBeVisible();
  });

  test("should display workout details", async ({ page }) => {
    await lowerBodyWorkout(page).click();

    await expect(page.getByText("LOWER BODY").first()).toBeVisible();
    await expect(page.getByRole("link", { name: /edit/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /delete/i })).toBeVisible();

    const exerciseCard = page.getByTestId("workout-detail-exercise-card");
    await expect(exerciseCard.first()).toBeVisible();
  });

  test("opens a workout after its last exercise has been removed", async ({
    page,
  }) => {
    const workout = await page.evaluate(() => {
      const workouts = JSON.parse(
        localStorage.getItem("fittrack-demo-workouts") ?? "[]",
      );
      const target = workouts.find(
        (item: { workout_focus?: string }) =>
          item.workout_focus === "Lower Body",
      );
      const sets = JSON.parse(
        localStorage.getItem("fittrack-demo-sets") ?? "[]",
      );
      localStorage.setItem(
        "fittrack-demo-sets",
        JSON.stringify(
          sets.filter(
            (set: { workout_id: number }) => set.workout_id !== target.id,
          ),
        ),
      );
      return target;
    });
    await page.reload();
    await page
      .getByRole("link", { name: /lower body/i })
      .last()
      .click();
    await expect(page).toHaveURL(new RegExp(`/workouts/${workout.id}/?$`));
    await expect(page.getByText("LOWER BODY").first()).toBeVisible();
    await expect(page.getByText("No exercises in this workout.")).toBeVisible();
    await expect(page.getByRole("button", { name: /delete/i })).toBeVisible();
  });

  test("should show edit and delete buttons in demo mode", async ({ page }) => {
    await lowerBodyWorkout(page).click();

    await expect(page.getByRole("link", { name: /edit/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /delete/i })).toBeVisible();
  });

  test("should delete workout in demo mode", async ({ page }) => {
    const initialWorkouts = await page.evaluate(() => {
      const data = localStorage.getItem("fittrack-demo-workouts");
      return data ? JSON.parse(data).length : 0;
    });

    await lowerBodyWorkout(page).click();
    await page.getByRole("button", { name: /delete/i }).click();

    const confirmButton = page.getByRole("button", {
      name: /confirm|yes|delete/i,
    });
    const isVisible = await confirmButton.isVisible().catch(() => false);
    if (isVisible) {
      await confirmButton.click();
    }

    await expect(page).toHaveURL("/workouts");

    const updatedWorkouts = await page.evaluate(() => {
      const data = localStorage.getItem("fittrack-demo-workouts");
      return data ? JSON.parse(data).length : 0;
    });
    expect(updatedWorkouts).toBe(initialWorkouts - 1);
  });
});
