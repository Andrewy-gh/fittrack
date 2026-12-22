import { logLift } from "../helpers/log-lift";
import { test, expect } from "@playwright/test";
import { authStatePath, hasAuthState } from "../helpers/local-e2e-auth";

test.describe("Authenticated - Workouts CRUD", () => {
  test.use({ storageState: authStatePath });
  test.describe.configure({ mode: "serial" });

  test.beforeEach(() => {
    test.skip(
      !hasAuthState(),
      "Missing auth state. Enable local E2E auth or configure Stack bootstrap credentials for Playwright.",
    );
  });

  test("supports create, read, update, delete", async ({ page }, testInfo) => {
    const suffix = `${Date.now()}-${testInfo.workerIndex}`;
    const focus = `E2E Focus ${suffix}`;
    const updatedFocus = `E2E Focus Updated ${suffix}`;
    const exerciseName = `E2E Exercise ${suffix}`;
    const saveWorkout = page.getByRole("button", { name: /^save$/i });

    await page.goto("/workouts");
    await expect(
      page.getByRole("heading", { name: "Workouts", exact: true, level: 1 }),
    ).toBeVisible();

    await page.getByRole("link", { name: /new workout/i }).click();
    await expect(
      page.getByRole("heading", { name: /today's training/i }),
    ).toBeVisible();

    const focusTrigger = page.getByRole("button", { name: /^Workout Focus / });
    await focusTrigger.click();
    await page
      .getByRole("combobox", { name: /workout focus options/i })
      .click();
    await page
      .getByRole("combobox", { name: /workout focus search/i })
      .fill(focus);
    await page.getByRole("option", { name: `Create "${focus}"` }).click();
    await page.getByRole("button", { name: /add today's focus/i }).click();

    await page.getByRole("link", { name: /add exercise/i }).click();
    await page.getByLabel(/search exercises/i).fill(exerciseName);
    await page.getByRole("button", { name: /^add$/i }).click();

    await logLift(page, "8", "135");
    await page.getByRole("button", { name: /back/i }).click();

    const createResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/api/workouts") &&
        response.request().method() === "POST",
    );
    await saveWorkout.click();
    const createResponse = await createResponsePromise;
    expect(createResponse.ok()).toBeTruthy();
    // Wait for the client to finish clearing the draft before leaving the form.
    await expect(
      page.getByText("Workout saved successfully", { exact: true }),
    ).toBeVisible();

    await page.goto("/workouts");

    await expect(
      page.getByRole("link", { name: /Resume manual workout/ }),
    ).toHaveCount(0);
    const workoutCard = page
      .getByRole("link")
      .filter({ hasText: focus.toUpperCase() })
      .first();
    await expect(workoutCard).toBeVisible();
    await workoutCard.click();

    await expect(page).toHaveURL(/\/workouts\/\d+\/?$/);
    await expect(
      page
        .getByRole("main")
        .locator('[data-slot="badge"]', { hasText: focus.toUpperCase() }),
    ).toBeVisible();

    await page.getByRole("link", { name: /edit/i }).click();
    await expect(
      page.getByRole("heading", { name: /edit training/i }),
    ).toBeVisible();

    await focusTrigger.click();
    await page
      .getByRole("combobox", { name: /workout focus options/i })
      .click();
    await page
      .getByRole("combobox", { name: /workout focus search/i })
      .fill(updatedFocus);
    await page
      .getByRole("option", { name: `Create "${updatedFocus}"` })
      .click();
    await page.getByRole("button", { name: /add today's focus/i }).click();

    const updateResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/api/workouts/") &&
        response.request().method() === "PUT",
    );
    await saveWorkout.click();
    const updateResponse = await updateResponsePromise;
    expect(updateResponse.ok()).toBeTruthy();

    await expect(page).toHaveURL(/\/workouts\/\d+\/?$/);
    await expect(
      page.getByRole("main").locator('[data-slot="badge"]', {
        hasText: updatedFocus.toUpperCase(),
      }),
    ).toBeVisible();

    const deleteResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/api/workouts/") &&
        response.request().method() === "DELETE",
    );
    await page.getByRole("button", { name: /^delete$/i }).click();
    await page.getByRole("button", { name: /delete workout/i }).click();
    const deleteResponse = await deleteResponsePromise;
    expect(deleteResponse.ok()).toBeTruthy();

    await expect(page).toHaveURL(/\/workouts\/?$/);
    await expect(
      page.getByRole("link").filter({
        hasText: updatedFocus.toUpperCase(),
      }),
    ).toHaveCount(0);
  });
});
