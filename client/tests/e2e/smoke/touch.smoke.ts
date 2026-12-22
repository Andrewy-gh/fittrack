import { expect, test, type Locator, type Page } from "@playwright/test";

type Point = { x: number; y: number };

async function center(target: Locator): Promise<Point> {
  await expect(target).toBeInViewport({ ratio: 1 });
  return target.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
}

// Playwright's touchscreen API only taps. Send a continuous single contact
// through Chromium's input pipeline, including hit testing and scroll handling.
async function drag(
  page: Page,
  from: Point,
  to: Point,
  holdUntilPickedUp?: Locator,
) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [from],
    });
    if (holdUntilPickedUp) {
      await expect(holdUntilPickedUp).toHaveAttribute("aria-pressed", "true");
    }
    for (let step = 1; step <= 12; step++) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          {
            x: from.x + ((to.x - from.x) * step) / 12,
            y: from.y + ((to.y - from.y) * step) / 12,
          },
        ],
      });
    }
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await session.detach();
  }
}

test("swiping the navigation drawer left dismisses it without following a link", async ({
  page,
}) => {
  await page.goto("/workouts");
  const trigger = page.getByRole("button", { name: "Open navigation menu" });
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  await trigger.tap();
  const drawer = page.getByRole("dialog", { name: "FitTrack" });
  await drawer.tap({ trial: true });
  const start = await center(drawer);
  await drag(page, start, { x: 5, y: start.y });
  await expect(drawer).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Workouts", exact: true }),
  ).toBeVisible();
});

test("a touch selection in the focus drawer is applied to the workout", async ({
  page,
}) => {
  await page.goto("/workouts/new");
  const focus = page.getByRole("button", { name: /^Workout Focus(?: |$)/ });
  await focus.tap();
  await page.getByRole("combobox", { name: "Workout focus options" }).tap();
  const drawer = page.getByRole("dialog", { name: "Workout focus options" });
  await drawer.getByRole("option", { name: "Lower Body" }).tap();
  await expect(drawer).toBeHidden();
  await page.getByRole("button", { name: "Add today's focus" }).tap();
  await expect(
    page.getByRole("dialog", { name: "Workout Focus", exact: true }),
  ).toHaveCount(0);
  await expect(focus).toHaveAccessibleName("Workout Focus Lower Body");
});

test("holding and dragging a workout exercise changes the saved order", async ({
  page,
}) => {
  await page.goto("/workouts");
  await page
    .getByRole("link", { name: /lower body/i })
    .first()
    .tap();
  await page.getByRole("link", { name: /edit/i }).tap();
  await page.getByRole("button", { name: "Edit order" }).tap();
  const handles = page.getByRole("button", { name: /^Reorder / });
  const squat = handles.first();
  await expect(squat).toHaveAccessibleName("Reorder Barbell Squat");
  await squat.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  const deadlift = page.getByRole("button", { name: "Reorder Deadlift" });
  await drag(page, await center(squat), await center(deadlift), squat);
  await expect(handles.first()).toHaveAccessibleName("Reorder Deadlift");
  const save = page.getByRole("button", {
    name: "Save",
    exact: true,
    disabled: false,
  });
  await save.tap(); // Commit the order, then the workout.
  await expect(page.getByRole("button", { name: "Edit order" })).toBeVisible();
  await save.tap();
  await expect(page).toHaveURL(/\/workouts\/\d+$/);
  await page.reload();
  const lifts = page
    .getByRole("main")
    .getByRole("link")
    .and(page.locator('a[href^="/exercises/"]'));
  await expect(lifts).toHaveText(["Deadlift", "Barbell Squat", "Pull-ups"]);
});
