import { expect, test } from "@playwright/test";
import { e2eFrontendMode } from "../../../scripts/local-server-config";

test.use({ viewport: { width: 320, height: 720 }, hasTouch: true });

test("keeps recent sets with their workout, in order, and links to the full history", async ({
  page,
  context,
}) => {
  await page.goto("/workouts");
  await expect(
    page.getByRole("link", { name: /lower body/i }).first(),
  ).toBeVisible();
  await page.evaluate(() => {
    const save = (key: string, data: unknown) =>
      localStorage.setItem(key, JSON.stringify(data));
    const date = "2026-12-15T16:00:00Z";
    const common = { user_id: "demo-user", created_at: date, updated_at: date };
    save("fittrack-demo-exercises", [
      { ...common, id: 2, name: "Bench Press" },
    ]);
    save("fittrack-demo-workouts", [
      {
        ...common,
        id: 71,
        date,
        dateIntent: { kind: "calendar", date: "2026-12-15" },
      },
      {
        ...common,
        id: 70,
        date: "2026-12-09T15:00:00Z",
        dateIntent: { kind: "calendar", date: "2026-12-09" },
      },
      {
        ...common,
        id: 69,
        date: "2026-12-09T08:00:00Z",
        dateIntent: { kind: "calendar", date: "2026-12-09" },
      },
    ]);
    const set = {
      ...common,
      exercise_id: 2,
      exercise_order: 1,
      workout_id: 71,
      set_type: "working",
      reps: 8,
    };
    const timing = { kind: "lift", seconds: 36, restTargetSeconds: 90 };
    save("fittrack-demo-sets", [
      {
        ...set,
        id: 1,
        set_order: 0,
        weight: 95,
        set_type: "warmup",
        timing: { ...timing, restSeconds: 0 },
      },
      { ...set, id: 2, set_order: 1, weight: 162.5, timing },
      {
        ...set,
        id: 3,
        exercise_order: 0,
        workout_id: 70,
        set_order: 0,
        weight: 125,
      },
      {
        ...set,
        id: 4,
        exercise_order: 0,
        workout_id: 70,
        set_order: 1,
        weight: 155,
        timing: { ...timing, restSeconds: 105 },
      },
      { ...set, id: 5, workout_id: 69, set_order: 0, weight: 100 },
    ]);
    save("workout-entry-form-data", {
      date: new Date().toISOString(),
      exercises: [{ name: "Bench Press", sets: [] }],
    });
  });
  // Only the production build installs a worker to serve the detail route offline.
  const preview = e2eFrontendMode() === "preview";
  if (preview) {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  }
  await page.goto("/workouts/new?exerciseIndex=0");
  const recent = page.getByRole("region", { name: "Recent Sets" });
  await expect(recent.getByRole("link")).toHaveText([
    "Tue 12/15/2026 Workout 71",
    "Wed 12/09/2026 Workout 70",
  ]);
  await expect(recent.getByRole("rowheader")).toHaveText(["1", "2", "2"], {
    useInnerText: true,
  });
  await expect(recent.getByRole("row", { name: /Warmup/ })).toContainText(
    "0:00",
  );
  await expect(
    recent
      .getByRole("row", { name: /162\.5 lb/ })
      .getByRole("cell", { name: "Not recorded" }),
  ).toHaveText("—", { useInnerText: true });
  await expect(
    recent.getByRole("cell", { name: "1:45 rest before next set" }),
  ).toBeVisible();
  await expect(
    recent.getByText("before next set", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Rest target" })).toHaveValue(
    "90",
  );
  await expect(recent.getByRole("button")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Start set" }),
  ).toBeInViewport();
  const checkWidth = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  await checkWidth();

  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const compact = recent.getByRole("table", {
    name: "Sets on Wed 12/09/2026, workout 70",
  });
  await expect(
    compact.getByRole("columnheader", { name: "Rest after" }),
  ).toBeAttached();
  await expect(
    compact
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader") })
      .getByRole("cell", { name: "1:45 rest before next set" }),
  ).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });

  if (preview) await context.setOffline(true);
  await recent.getByRole("link", { name: "Wed 12/09/2026 Workout 70" }).click();
  const detail = page.getByRole("table", { name: "Bench Press sets" });
  await expect(detail).toContainText("125 lb");
  await expect(detail.getByRole("cell", { name: "1:45 rest" })).toBeVisible();
  if (preview) await context.setOffline(false);
  await checkWidth();
  await page.getByRole("link", { name: "Bench Press", exact: true }).click();
  for (const id of [69, 70]) {
    await expect(
      page.getByRole("link", { name: `Wed 12/09/2026 Workout ${id}` }),
    ).toContainText(`Workout ${id}`);
  }
  const history = page.getByRole("table", {
    name: "Sets on Tue 12/15/2026, workout 71",
  });
  await expect(history.getByRole("cell", { name: "0:00 rest" })).toBeVisible();
  await checkWidth();
  await page.getByRole("link", { name: "Tue 12/15/2026 Workout 71" }).click();
  await expect(page).toHaveURL(/\/workouts\/71\/?$/);
});
