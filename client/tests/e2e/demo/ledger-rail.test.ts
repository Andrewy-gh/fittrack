import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("times a lift, carry and cardio on a phone, then saves the session", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const checkWidth = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  const add = page.getByRole("link", { name: "Add Exercise" });
  async function addCustom(name: string) {
    await add.click();
    await page.getByLabel("Search exercises").fill(name);
    await page.getByRole("button", { name: /^Create/ }).click();
  }

  await page.goto("/workouts/new");
  const alerts = page.getByRole("switch", { name: "Timer alerts" });
  const bell = button("Timer alerts");
  await expect(alerts).not.toBeChecked();
  await alerts.click();
  await expect(alerts).toBeChecked();
  await expect(button("Preview sound")).toBeVisible();
  await expect(page.getByText(/In-app sound only/)).toBeVisible();
  await button("Start timer").click();
  await add.click();
  await button("Use your exercise Bench Press").click();
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  await expect(button("Preview sound")).toHaveCount(0);
  await bell.click();
  await expect(bell).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button("Edit next set")).toHaveText(/^Next set/);
  await button("Start set").click();
  await page.getByLabel("Weight (lb)").fill("135");
  await page.getByLabel("Reps", { exact: true }).fill("8");
  await button("Start timer").click();
  await expect(button("Edit current set")).toHaveText(/^1/);
  await button("Pause workout").click();
  await page.reload();
  await expect(button("Finish set")).toBeDisabled();
  await button("Resume workout").click();
  await button("Finish set").click();
  await button("+15s").click();
  await expect(page.getByText("Rest after", { exact: true })).toBeVisible();
  await expect(
    button("Edit set 1").getByText("—", { exact: true }),
  ).toBeVisible();
  await checkWidth();
  await expect(page.getByRole("group", { name: "Rest timer" })).toContainText(
    "1:45 target",
  );
  await button("Back").click();

  await addCustom("Loaded Carry Test");
  await expect(bell).toHaveAttribute("aria-pressed", "false");
  await bell.click();
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  await button("5s lead-in on").click();
  await button("Start set").click();
  await page.getByLabel("Weight per hand (lb)").fill("50");
  await page.getByLabel("Distance (m, optional)").fill("40");
  await page.getByLabel("Carry target (seconds, optional)").fill("1");
  await button("Start timer").click();
  await expect(page.getByText("Target reached")).toBeVisible();
  await expect(button("Finish set")).toBeEnabled();
  await button("Finish set").click();
  await button("Back").click();

  await expect(alerts).toBeChecked();
  await addCustom("Treadmill Test");
  await button("Edit next interval").click();
  await page.getByLabel("Speed (mph, optional)").fill("6");
  await button("Update set").click();
  await button("Start interval").click();
  await button("Finish interval").click();
  await expect(button("Edit set 1")).toContainText("6 mph");
  await button("Back").click();
  await button("Save").click();
  await expect(button("Start timer")).toBeVisible();
  await page.goto("/workouts");
  await page
    .getByRole("link", { name: /\d{1,2}:\d{2}/ })
    .first()
    .click();
  await expect(page.getByText(/Workout time ·/)).toBeVisible();
  await expect(
    page.getByRole("cell", { name: /rest before next set$/ }),
  ).toHaveCount(2);
  await expect(page.getByRole("cell", { name: /\d+:\d{2} work$/ })).toHaveCount(
    3,
  );
  await checkWidth();
  await expect(page.getByText(/50 lb\/hand · 40 m/)).toBeVisible();
  await expect(page.getByRole("cell", { name: "6 mph" })).toBeVisible();
  await expect(page.getByText("135 lb", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Edit" }).click();
  await page
    .getByTestId("edit-workout-exercise-card")
    .filter({ hasText: "Bench Press" })
    .click();
  await expect(button("Edit set 1").getByText(/^\d+:\d{2}$/)).toBeVisible();
  await expect(
    button("Edit set 1").getByText("before next set", { exact: true }),
  ).toBeVisible();
  await checkWidth();
});

test("advances through untimed rows on a phone and keeps the count on cancel", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/workouts");
  await page.evaluate(() =>
    localStorage.setItem(
      "workout-entry-form-data",
      JSON.stringify({
        date: new Date().toISOString(),
        exercises: [
          {
            name: "Bench Press",
            sets: [
              { weight: 45, reps: 8, setType: "warmup" },
              { weight: 90, reps: 5, setType: "working" },
            ],
          },
        ],
      }),
    ),
  );
  await page.goto("/workouts/new?exerciseIndex=0");
  await expect(button("Edit set 1")).toContainText("Warmup");
  await expect(button("Add Set")).toHaveCount(0);
  await expect(button("Repeat last set")).toHaveCount(0);
  await button("Start set").click();
  await expect(button("Edit current set")).toContainText("45 lb × 8 reps");
  await button("Finish set").click();
  await page.reload();
  await button("Start set").click();
  await expect(button("Edit current set")).toContainText("90 lb × 5 reps");
  await expect(button("Edit set 1").getByText(/^\d+:\d{2}$/)).toBeVisible();
  await button("Finish set").click();
  await expect(button("Edit next set")).toContainText("Next set");
  await button("Start set").click();
  await expect(button("Edit current set")).toHaveText(/^3/);
  await button("Cancel set").click();
  await expect(button("Edit next set")).toContainText("Next set");
  await expect(page.getByText(/2 sets ·/)).toBeVisible();
});

for (const theme of ["light", "dark"]) {
  test(`logging controls fit a narrow phone through double text in ${theme} mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/workouts");
    await page.evaluate((theme) => {
      localStorage.setItem("vite-ui-theme", theme);
      localStorage.setItem(
        "workout-entry-form-data",
        JSON.stringify({
          date: new Date().toISOString(),
          exercises: [
            {
              name: "Bench Press",
              sets: [{ weight: 90, reps: 5, setType: "working" }],
            },
          ],
        }),
      );
    }, theme);
    await page.goto("/workouts/new?exerciseIndex=0");
    const rail = page.getByRole("region", { name: "Set timer" });
    const button = (name: string) =>
      rail.getByRole("button", { name, exact: true });
    await expect(
      rail.getByRole("heading", { name: "Today's Sets" }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    async function checkLayout() {
      for (const scale of [100, 150, 200]) {
        await page.evaluate((scale) => {
          document.documentElement.style.fontSize = scale + "%";
        }, scale);
        await expect
          .poll(() =>
            rail.evaluate((element) => ({
              pageOverflow:
                document.documentElement.scrollWidth - window.innerWidth,
              railOverflow: element.scrollWidth - element.clientWidth,
            })),
          )
          .toEqual({ pageOverflow: 0, railOverflow: 0 });
      }
    }

    await checkLayout();
    await button("Start set").click();
    await expect(rail.getByLabel("Workout time")).toBeVisible();
    await checkLayout();
    await button("Pause workout").click();
    await expect(button("Finish set")).toBeDisabled();
    await checkLayout();
    await button("Resume workout").click();
    await button("Finish set").click();
    await expect(rail.getByRole("group", { name: "Rest timer" })).toBeVisible();
    await checkLayout();
    await button("+15s").click();
    await button("Start set").click();
    await expect(button("Finish set")).toBeEnabled();
  });
}
