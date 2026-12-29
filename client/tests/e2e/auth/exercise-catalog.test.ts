import { logLift } from "../helpers/log-lift";
import { expect, test } from "@playwright/test";
import { authStatePath } from "../helpers/local-e2e-auth";

// Run with local E2E authentication against an isolated migrated database.
test.use({
  storageState: authStatePath,
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
});
test.describe.configure({ mode: "serial" });

test.beforeEach(() => {
  test.skip(
    process.env.E2E_LOCAL_AUTH_ENABLED !== "true",
    "Requires isolated local E2E authentication",
  );
});

for (const viewport of [
  { width: 1280, height: 1000 },
  { width: 390, height: 844 },
]) {
  test(`catalog selection and classification preserve history at ${viewport.width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() =>
      localStorage.setItem("vite-ui-theme", "dark"),
    );
    const headers = {
      "x-fittrack-dev-e2e-user":
        process.env.E2E_LOCAL_AUTH_USER_ID ?? "local-e2e-user",
    };
    const catalogName = viewport.width === 390 ? "Pushups" : "Plank";
    const animations = process.env.VITE_ENABLE_EXERCISE_ANIMATIONS === "true";
    const demonstration = page.getByRole("button", {
      name: "Exercise demonstration",
    });
    async function openDemonstration(name: string) {
      await expect(demonstration).toHaveAttribute("aria-expanded", "false");
      await demonstration.click();
      const image = page.getByRole("img", {
        name: name + " movement demonstration",
        exact: true,
      });
      await expect(image.locator("canvas")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Reset view" }),
      ).toBeEnabled();
    }
    const list = await page.request.get("/api/exercises", { headers });
    expect(list.ok()).toBeTruthy();
    const existing = (await list.json()) as Array<{ id: number; name: string }>;
    expect(
      existing.find((entry) => entry.name === catalogName),
      "Use an isolated database without this fixture exercise",
    ).toBeUndefined();
    let exerciseId: number | undefined;
    let workoutId: number | undefined;
    try {
      await page.goto("/workouts/new?addExercise=true");
      const search = page.getByLabel("Search exercises and catalog");
      await expect(search).toBeFocused();
      await search.fill(catalogName);
      const fromCatalog = page.getByRole("button", {
        name: `Add from catalog ${catalogName}, body only`,
      });
      await expect(fromCatalog).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("catalog-picker.png"),
        fullPage: true,
      });
      await fromCatalog.click();
      await logLift(page, "10");
      await page.getByRole("button", { name: "Back", exact: true }).click();
      const saved = page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/workouts") &&
          response.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Save", exact: true }).click();
      expect((await saved).ok()).toBeTruthy();
      const rows = (await (
        await page.request.get("/api/exercises", { headers })
      ).json()) as Array<{ id: number; name: string }>;
      exerciseId = rows.find((entry) => entry.name === catalogName)?.id;
      expect(exerciseId).toBeDefined();
      const original = await (
        await page.request.get(`/api/exercises/${exerciseId}`, { headers })
      ).json();
      expect(original.exercise.catalog.id).toBe(catalogName);
      expect(original.sets).toHaveLength(1);
      workoutId = original.sets[0].workout_id;
      const customName = `My ${catalogName.toLowerCase()} ${viewport.width}`;
      expect(
        (
          await page.request.patch(`/api/exercises/${exerciseId}`, {
            headers,
            data: { name: customName },
          })
        ).ok(),
      ).toBeTruthy();
      await page.goto(`/exercises/${exerciseId}`);
      await expect(
        page.getByRole("heading", { name: customName, exact: true }),
      ).toBeVisible();
      if (animations) await openDemonstration(catalogName);
      else await expect(demonstration).toHaveCount(0);
      await page.getByRole("button", { name: "Change match" }).click();
      await page.getByLabel("Search catalog").fill("dumbbell bench");
      await page
        .getByRole("button", { name: "Dumbbell Bench Press", exact: true })
        .click();
      await expect(
        page.getByText("Equipment: dumbbell", { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("dialog")).not.toBeVisible();
      if (animations) {
        await expect(
          page.getByRole("img", {
            name: catalogName + " movement demonstration",
          }),
        ).toHaveCount(0);
        await openDemonstration("Dumbbell Bench Press");
      }
      await page.screenshot({
        path: testInfo.outputPath("classification.png"),
        fullPage: true,
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBeTruthy();
      await page.getByRole("button", { name: "Remove match" }).click();
      await expect(page.getByText("Not linked to the catalog")).toBeVisible();
      await expect(demonstration).toHaveCount(0);
      await expect(
        page.getByRole("img", { name: /movement demonstration/ }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Find a match" }).click();
      await page.getByLabel("Search catalog").fill("no such exercise");
      await expect(page.getByText(/No catalog matches/)).toBeVisible();
      await page.getByLabel("Search catalog").fill(catalogName);
      await page
        .getByRole("button", { name: catalogName, exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Change match" }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("heading", { name: customName, exact: true }),
      ).toBeVisible();
      if (animations) await openDemonstration(catalogName);
      const after = await (
        await page.request.get(`/api/exercises/${exerciseId}`, { headers })
      ).json();
      expect(after.exercise.id).toBe(original.exercise.id);
      expect(after.exercise.name).toBe(customName);
      expect(after.exercise.catalog.id).toBe(catalogName);
      expect(
        after.sets.map((set: Record<string, unknown>) => ({
          ...set,
          exercise_name: catalogName,
        })),
      ).toEqual(original.sets);
    } finally {
      if (workoutId)
        await page.request.delete(`/api/workouts/${workoutId}`, { headers });
      if (exerciseId)
        await page.request.delete(`/api/exercises/${exerciseId}`, { headers });
    }
  });
}

test("a same-named exercise is reused, and linked only when asked", async ({
  page,
}) => {
  const headers = {
    "x-fittrack-dev-e2e-user":
      process.env.E2E_LOCAL_AUTH_USER_ID ?? "local-e2e-user",
  };
  type Row = { id: number; name: string; catalog_id: string | null };
  const list = async (): Promise<Row[]> =>
    (await page.request.get("/api/exercises", { headers })).json();
  const created = await page.request.post("/api/exercises", {
    headers,
    data: { name: "JM press" },
  });
  const { id, catalog_id }: Row = await created.json();
  expect(catalog_id).toBeNull();
  const added: number[] = [id];

  try {
    await page.goto("/workouts/new?addExercise=true");
    await page.getByLabel("Search exercises and catalog").fill("jm press");
    await page
      .getByRole("button", {
        name: /^Add from catalog JM Press.*you have this/,
      })
      .click();

    await expect(
      page.getByRole("heading", { name: "JM press", exact: true }),
    ).toBeFocused();
    const offer = page.getByRole("region", { name: "Link to the catalog" });
    await expect(offer).toContainText("Using your JM press.");
    await expect(page.getByRole("button", { name: "Start set" })).toBeEnabled();
    expect((await list()).find((row) => row.id === id)?.catalog_id).toBeNull();

    // A failed save leaves the workout alone and can be retried.
    await page.route("**/api/exercises/*/catalog", (route) => route.abort());
    await offer.getByRole("button", { name: "Link", exact: true }).click();
    await expect(offer.getByRole("alert")).toBeVisible();
    await page.unroute("**/api/exercises/*/catalog");
    await offer.getByRole("button", { name: "Try again" }).click();
    await expect(offer).toContainText("Linked to JM Press.");
    expect(
      (await list()).filter((row) => /^jm press$/i.test(row.name)),
    ).toEqual([
      expect.objectContaining({ id, name: "JM press", catalog_id: "JM_Press" }),
    ]);

    // The Exercises page lists it with its marks, and adds from the catalog.
    await page.goto("/exercises");
    await expect(
      page.getByRole("link", { name: /JM press.*barbell.*Catalog/ }),
    ).toBeVisible();
    await page.getByLabel("Search your exercises").fill("thigh abductor");
    await page.getByRole("button", { name: /See \d+ in the catalog/ }).click();
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/exercises") &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Add from catalog Thigh Abductor/ })
      .press("Enter");
    const response = await saved;
    expect(response.ok()).toBeTruthy();
    const exercise: Row = await response.json();
    added.push(exercise.id);
    expect(exercise.catalog_id).toBe("Thigh_Abductor");
    await expect(page.getByText("Added Thigh Abductor")).toBeVisible();
    await expect(page).toHaveURL(/\/exercises$/);
    await expect(
      page.getByRole("button", { name: "Add Exercise" }),
    ).toBeFocused();
    await expect(page.getByLabel("Search your exercises")).toHaveValue(
      "thigh abductor",
    );
    await page.getByRole("link", { name: /Thigh Abductor.*Catalog/ }).click();
    await expect(page).toHaveURL(`/exercises/${exercise.id}`);
    await expect(page.locator("main h1")).toBeFocused();
    await expect(
      page.getByRole("button", { name: "Change match" }),
    ).toBeVisible();
  } finally {
    for (const exerciseId of added)
      await page.request.delete(`/api/exercises/${exerciseId}`, { headers });
  }
});
