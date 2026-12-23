import { expect, test } from "@playwright/test";
import { authStatePath, hasAuthState } from "../helpers/local-e2e-auth";

test.use({
  storageState: authStatePath,
  viewport: { width: 375, height: 667 },
  hasTouch: true,
});

// Run before the page fixture tries to read storageState on guest builds.
test.beforeEach(() => {
  test.skip(!hasAuthState(), "Requires authenticated Workouts");
});

test("Back after editing a suggested set returns to Workouts with Resume above navigation", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  // Only the inbox is synthetic. Starting, editing and resuming use device storage.
  const drafts = Array.from({ length: 10 }, (_, index) => ({
    id: crypto.randomUUID(),
    client: "Claude",
    createdAt: "2026-12-14T12:00:00Z",
    proposal: {
      focus: "Proposal " + (index + 1),
      exercises: [
        { name: "Barbell Deadlift", sets: [{ weightLb: 45, reps: 5 }] },
      ],
    },
  }));
  await page.route("**/api/assistant-drafts", (route) =>
    route.fulfill({ json: drafts }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/workouts");
  await button("View all (10)").tap();
  await page.getByRole("button", { name: /Proposal 10/ }).tap();
  await button("Start workout").tap();
  await button("Edit Barbell Deadlift").tap();
  await button("Edit set 1").tap();
  await page
    .getByRole("dialog", { name: "Edit Set" })
    .getByLabel("Weight (lb)", { exact: true })
    .fill("50");
  await button("Update set").tap();
  await button("Back").tap();
  await expect(button("Start timer")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/workouts\/?$/);
  const resume = page.getByRole("link", {
    name: /Resume assistant workout.*Proposal 10/,
  });
  await expect(resume).toBeVisible();
  await expect(button("Other suggestions (9)")).toBeVisible();
  await expect(button("Start workout")).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "PWA navigation" });
  const filter = page.getByRole("combobox", { name: /Focus Area/i });
  await filter.scrollIntoViewIfNeeded();
  const bottom = (locator: typeof resume) =>
    locator.evaluate((el) => el.getBoundingClientRect().bottom);
  const top = (locator: typeof resume) =>
    locator.evaluate((el) => el.getBoundingClientRect().top);
  expect(await bottom(filter)).toBeLessThanOrEqual(await top(resume));
  expect(await bottom(resume)).toBeLessThanOrEqual(await top(nav));
  await resume.tap();
  await button("Edit Barbell Deadlift").tap();
  await expect(button("Edit set 1")).toContainText("50");
});
