import { expect, test } from "@playwright/test";

test.skip(
  process.env.VITE_ENABLE_EXERCISE_ANIMATIONS !== "true",
  "Requires the opt-in animation build",
);
test.use({ launchOptions: { args: ["--disable-webgl"] } });

test("missing WebGL2 leaves exercise details usable", async ({ page }) => {
  await page.goto("/exercises/2");
  const toggle = page.getByRole("button", { name: "Exercise demonstration" });
  await toggle.click();
  await expect(page.getByText(/demonstration couldn’t load/)).toBeVisible();
  await toggle.click();
  await expect(
    page.getByRole("button", { name: "Edit", exact: true }),
  ).toBeEnabled();
  await expect(page.locator("canvas")).toHaveCount(0);
});
