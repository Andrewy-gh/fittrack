import { expect, test } from "@playwright/test";

test("adds a missing exercise by keyboard and announces its page", async ({
  page,
}) => {
  await page.goto("/exercises");
  await expect(page).toHaveTitle("Exercises | FitTrack");
  await page.getByLabel("Search exercises").fill("Zercher Squat");
  await expect(page.getByText("No exercises found matching")).toBeVisible();

  await page.getByRole("button", { name: "Add Exercise" }).press("Enter");
  await expect(page.getByLabel("Exercise name")).toHaveValue("Zercher Squat");
  await page.getByLabel("Exercise name").press("Enter");

  const heading = page.getByRole("heading", { name: "Zercher Squat" });
  await expect(heading).toBeFocused();
  await expect(page).toHaveTitle("Exercise Details | FitTrack");

  await page.goto("/exercises");
  await expect(page.getByRole("link", { name: "Zercher Squat" })).toBeVisible();
});

test("dialogs fade without zooming when motion is reduced", async ({
  page,
}) => {
  const enterScale = () =>
    page
      .getByRole("dialog")
      .evaluate((dialog) =>
        getComputedStyle(dialog).getPropertyValue("--tw-enter-scale").trim(),
      );
  await page.goto("/exercises");
  await page.getByRole("button", { name: "Add Exercise" }).click();
  expect(Number(await enterScale())).toBeLessThan(1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await enterScale()).toBe("1");
});
