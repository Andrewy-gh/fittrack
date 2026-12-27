import { expect, test } from "@playwright/test";
import { e2eFrontendMode } from "../../../scripts/local-server-config";
import { logLift } from "../helpers/log-lift";

test("a guest can resume a first-visit draft offline without warming the editor cache", async ({
  page,
  context,
}) => {
  test.skip(e2eFrontendMode() !== "preview", "Requires the production worker");

  await page.goto("/workouts/new");
  await page.getByRole("link", { name: "Add Exercise" }).click();
  await page
    .getByRole("button", { name: "Use your exercise Bench Press" })
    .click();
  await logLift(page, "8", "135");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit Bench Press" }),
  ).toBeVisible();

  // The first page loads its modules before the worker controls it. A new
  // document must recover the draft using only the installed shell.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(
    false,
  );
  await page.close();
  await context.setOffline(true);
  const reopened = await context.newPage();
  await reopened.goto("/workouts");
  await reopened.getByRole("link", { name: /Resume manual workout/ }).click();
  const exercise = reopened.getByRole("button", { name: "Edit Bench Press" });
  await expect(exercise).toBeVisible();
  await exercise.click();
  await expect(
    reopened.getByRole("button", { name: "Edit set 1" }),
  ).toContainText("135");
});
