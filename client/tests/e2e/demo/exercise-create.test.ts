import { expect, test } from "@playwright/test";

test("adds a missing exercise by keyboard and announces its page", async ({
  page,
}) => {
  await page.goto("/exercises");
  await expect(page).toHaveTitle("Exercises | FitTrack");
  await page.getByLabel("Search your exercises").fill("Zercher Squat");
  await expect(page.getByText("None of your exercises match.")).toBeVisible();

  await page.getByRole("button", { name: "Add Exercise" }).press("Enter");
  const search = page.getByRole("dialog").getByLabel("Search exercises");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Zercher Squat");
  await page.getByRole("button", { name: /^Create/ }).press("Enter");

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

test("reduced-motion dialogs and drawers still close and return focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/exercises");
  for (const name of ["Add Exercise", "Open navigation menu"]) {
    const trigger = page.getByRole("button", { name });
    await trigger.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("[data-slot$=overlay]")).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
  await page.getByRole("link", { name: "Barbell Squat" }).click();
  await expect(page).toHaveURL(/\/exercises\/\d+$/);
});
