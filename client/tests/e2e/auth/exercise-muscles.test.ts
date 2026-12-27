import { expect, test } from "@playwright/test";
import { authStatePath } from "../helpers/local-e2e-auth";

// Run with local E2E authentication against an isolated migrated database.
test.use({ storageState: authStatePath });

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
  test(`chosen muscles replace the catalog's and reset to them at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const headers = {
      "x-fittrack-dev-e2e-user":
        process.env.E2E_LOCAL_AUTH_USER_ID ?? "local-e2e-user",
    };
    const created = await page.request.post("/api/exercises", {
      headers,
      data: { name: `Muscle picker squat ${viewport.width}` },
    });
    expect(created.ok()).toBeTruthy();
    const path = `/api/exercises/${(await created.json()).id}`;
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    try {
      await page.goto(path.replace("/api", ""));
      await button("Choose muscles").click();
      await expect(button("Save")).toBeDisabled();
      await button("Quadriceps").click();
      // The click waited for the opening animation, so positions are settled.
      const before = await button("Calves").boundingBox();
      await button("Glutes").click();
      await button("Secondary (0)").click();
      await button("Hamstrings").click();
      expect(await button("Calves").boundingBox()).toEqual(before);
      await button("Save").click();
      await expect(dialog).toHaveCount(0);
      await expect(button("Edit muscles")).toBeFocused();

      // A later catalog match keeps the choice until the user resets it.
      const matched = await page.request.put(`${path}/catalog`, {
        headers,
        data: { catalog_id: "Pushups" },
      });
      expect(matched.ok()).toBeTruthy();
      await page.reload();
      await expect(page.getByText("Primary: Glutes, quadriceps")).toBeVisible();
      await expect(page.getByText("Secondary: Hamstrings")).toBeVisible();
      await button("Reset to catalog").click();
      await expect(page.getByText("From the catalog: Pushups")).toBeVisible();
      await expect(page.getByText("Primary: Chest")).toBeVisible();

      await button("Edit muscles").click();
      await expect(button("Chest, primary")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await button("Cancel").click();
      await expect(dialog).toHaveCount(0);
      const saved = await (await page.request.get(path, { headers })).json();
      expect(saved.exercise.muscles).toBeUndefined();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBeTruthy();
    } finally {
      await page.request.delete(path, { headers });
    }
  });
}
