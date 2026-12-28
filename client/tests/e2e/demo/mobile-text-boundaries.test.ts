import { test, expect } from "@playwright/test";

for (const entry of ["workout", "exercises"] as const) {
  test(`exercise picker keeps search and Create above the keyboard from ${entry}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "maxTouchPoints", { value: 1 });
    });
    await page.goto(
      entry === "workout" ? "/workouts/new?addExercise=true" : "/exercises",
    );
    if (entry === "exercises") {
      await page.getByRole("button", { name: "Add Exercise" }).click();
    }

    const search = page.getByRole("textbox", { name: "Search exercises" });
    await search.fill("E");
    const visibleArea = { top: 40, height: entry === "workout" ? 257 : 232 };
    await page.evaluate(({ top, height }) => {
      const viewport = window.visualViewport;
      if (!viewport)
        throw new Error("VisualViewport is required for this test");
      // A touch browser can report the new measurements after its resize event.
      viewport.dispatchEvent(new Event("resize"));
      window.setTimeout(() => {
        Object.defineProperties(viewport, {
          height: { value: height },
          offsetTop: { value: top },
        });
      }, 100);
    }, visibleArea);

    const create = page.getByRole("button", { name: "Create “E”" });
    const bounds = async () => ({
      search: await search.boundingBox(),
      create: await create.boundingBox(),
    });
    await expect
      .poll(async () => {
        const controls = await bounds();
        return [controls.search, controls.create].every(
          (box) =>
            box &&
            box.x >= 0 &&
            box.x + box.width <= 390 &&
            box.y >= visibleArea.top &&
            box.y + box.height <= visibleArea.top + visibleArea.height,
        );
      })
      .toBe(true);

    const before = await bounds();
    const results = page.getByRole("region", { name: "Your exercises" });
    const lastResult = results.getByRole("button", {
      name: /your exercise Overhead Press/,
    });
    const resultTop = (await lastResult.boundingBox())?.y;
    expect(resultTop).toBeDefined();
    await lastResult.focus();
    await expect
      .poll(async () => (await lastResult.boundingBox())?.y)
      .toBeLessThan(resultTop ?? 0);
    await expect.poll(bounds).toEqual(before);

    for (const control of [search, create]) {
      await expect
        .poll(() =>
          control.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return element.contains(
              document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2,
              ),
            );
          }),
        )
        .toBe(true);
    }
  });
}

test("create: text boundaries preserve drafts and allow Unicode at the server limit", async ({
  page,
}) => {
  const valid = "🏋".repeat(256);
  const invalid = valid + "a";
  await page.goto("/workouts");
  await expect(
    page.getByRole("link", { name: /lower body/i }).first(),
  ).toBeVisible();
  await page.evaluate(() =>
    localStorage.setItem(
      "workout-entry-form-data",
      JSON.stringify({
        date: new Date().toISOString(),
        notes: "",
        workoutFocus: "",
        exercises: [
          { name: "Bench Press", sets: [{ reps: 10, setType: "working" }] },
        ],
      }),
    ),
  );
  await page.goto("/workouts/new");
  const notesTrigger = page.getByRole("button", { name: /^Notes / });
  await notesTrigger.click();
  const notes = page.getByRole("textbox", { name: "Notes", exact: true });
  await notes.fill(invalid);
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
    "Notes must be 256 characters or less.",
  );
  await expect(notes).toHaveValue(invalid);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await notesTrigger.click();
  await expect(notes).toHaveValue(invalid);
  await notes.fill(valid);
  await expect(
    page.getByText("256/256 characters", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await page.getByRole("button", { name: /^Workout Focus / }).click();
  await page.getByRole("combobox", { name: "Workout focus options" }).click();
  const search = page.getByRole("combobox", { name: "Workout focus search" });
  await search.fill(invalid);
  await expect(
    page.getByRole("alert").filter({ hasText: "Workout focus must be 256" }),
  ).toBeVisible();
  await expect(page.getByRole("option", { name: /^Create/ })).toHaveCount(0);
  await expect(search).toHaveValue(invalid);
  await search.fill(valid);
  await page
    .getByRole("option", { name: /^Create/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Update focus" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(async () =>
      page.evaluate((text) => {
        const workouts = JSON.parse(
          localStorage.getItem("fittrack-demo-workouts") ?? "[]",
        );
        return workouts.some(
          (workout: { notes?: string; workout_focus?: string }) =>
            workout.notes === text && workout.workout_focus === text,
        );
      }, valid),
    )
    .toBe(true);
});

test("notes dialog stays scrollable in a short enlarged-text viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 360 });
  await page.goto("/workouts/new");
  await page.getByRole("button", { name: /^Notes / }).click();
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  const dialog = page.getByRole("dialog", { name: "Notes", exact: true });
  await expect
    .poll(() =>
      dialog.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return (
          box.top >= 0 &&
          box.bottom <= innerHeight &&
          element.scrollHeight > element.clientHeight
        );
      }),
    )
    .toBe(true);
  await dialog
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await expect(dialog).toHaveCount(0);
});

test("catalog keeps full names and controls apart at 320px with enlarged text", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/exercises");
  await expect(
    page.getByRole("heading", { name: "Exercises", exact: true }),
  ).toBeVisible();
  const names = [
    "Single-Arm Half-Kneeling High-to-Low Cable Chop with Contralateral Pause and Extended Range of Motion",
    "X".repeat(256),
    "肩🏋".repeat(100),
  ];
  await page.evaluate((names) => {
    const time = new Date().toISOString();
    localStorage.setItem(
      "fittrack-demo-exercises",
      JSON.stringify(
        names.map((name, index) => ({
          id: index + 1,
          name,
          user_id: "demo-user",
          created_at: time,
          updated_at: time,
        })),
      ),
    );
  }, names);
  await page.reload();
  await expect(
    page.getByRole("link", { name: names[1], exact: true }),
  ).toBeVisible();
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  const layout = await page
    .getByRole("link", { name: names[1], exact: true })
    .evaluate((link) => {
      const heading = link.querySelector("h2");
      const icon = link.querySelector("svg");
      if (!heading || !icon)
        throw new Error("Missing exercise label or control");
      return {
        textRight: heading.getBoundingClientRect().right,
        iconLeft: icon.getBoundingClientRect().left,
        iconWidth: icon.getBoundingClientRect().width,
        pageWidth: document.documentElement.scrollWidth,
        viewport: innerWidth,
      };
    });
  expect(layout.textRight).toBeLessThanOrEqual(layout.iconLeft);
  expect(layout.iconWidth).toBeGreaterThanOrEqual(40);
  expect(layout.pageWidth).toBe(layout.viewport);
});

test("next-set dialog keeps its submit button reachable in a short enlarged-text viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 360 });
  await page.goto("/workouts/new?addExercise=true");
  await page
    .getByRole("button", { name: "Use your exercise Bench Press" })
    .click();
  await page.getByRole("button", { name: "Start set", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Next set", exact: true });
  await page.evaluate(() => (document.documentElement.style.fontSize = "32px"));
  await expect
    .poll(() =>
      dialog.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return (
          box.top >= 0 &&
          box.bottom <= innerHeight &&
          element.scrollHeight > element.clientHeight
        );
      }),
    )
    .toBe(true);
  await dialog.getByLabel("Reps", { exact: true }).fill("5");
  await dialog
    .getByRole("button", { name: "Start timer", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
});
