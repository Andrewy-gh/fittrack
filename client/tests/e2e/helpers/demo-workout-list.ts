import { expect, type Page } from "@playwright/test";

export const lowerBodyWorkout = (page: Page) =>
  page.getByRole("link", { name: /lower body/i }).first();

export async function resetDemoWorkoutList(page: Page, timeout?: number) {
  await page.goto("/workouts");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  // The route seeds demo storage after the document load event.
  await expect(lowerBodyWorkout(page)).toBeVisible({ timeout });
}
