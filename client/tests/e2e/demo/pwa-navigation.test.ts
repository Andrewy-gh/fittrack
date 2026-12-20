import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 393, height: 852 }, colorScheme: "dark" });

test("PWA navigation moves to the top only while the onscreen keyboard is open", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  await page.goto("/exercises");
  const search = page.getByPlaceholder("Search/add exercises...");
  await expect(search).toBeVisible();
  const nav = page.getByRole("navigation", { name: "PWA navigation" });
  const atBottom = { x: 0, width: 393, bottom: 852 };
  const measure = () =>
    nav.evaluate((element) => {
      const { x, y, width, bottom } = element.getBoundingClientRect();
      return { x, y, width, bottom };
    });
  await expect.poll(measure).toMatchObject(atBottom);
  await search.focus();
  await expect.poll(measure).toMatchObject(atBottom);

  // Desktop Chromium doesn't open an OS keyboard. Simulate its effect on
  // the visual viewport without resizing the layout viewport.
  const resizeVisualViewport = (occludedHeight: number, scale = 1) =>
    page.evaluate(
      ({ occludedHeight, scale }) => {
        const viewport = window.visualViewport;
        if (!viewport)
          throw new Error("VisualViewport is required for this test");
        Object.defineProperties(viewport, {
          height: {
            configurable: true,
            value: (innerHeight - occludedHeight) / scale,
          },
          scale: { configurable: true, value: scale },
        });
        viewport.dispatchEvent(new Event("resize"));
      },
      { occludedHeight, scale },
    );
  await resizeVisualViewport(0, 1.5);
  await expect.poll(measure).toMatchObject(atBottom);
  await resizeVisualViewport(300);
  await expect.poll(measure).toMatchObject({ x: 0, y: 0, width: 393 });
  await expect(search).toBeFocused();
  // Keep this check independent of how many exercises the demo seeds.
  await page.addStyleTag({ content: "body { min-height: 150vh; }" });
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect(nav).not.toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(measure).toMatchObject({ y: 0 });

  await resizeVisualViewport(0);
  await expect.poll(measure).toMatchObject(atBottom);
  await expect(search).toBeFocused();
});

test("PWA navigation shrinks scrolling down and expands scrolling up", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    localStorage.setItem("vite-ui-theme", "dark");
  });
  await page.goto("/workouts");
  await expect(
    page.getByRole("link", { name: /lower body/i }).first(),
  ).toBeVisible();
  const nav = page.getByRole("navigation", { name: "PWA navigation" });
  const tab = nav.getByRole("link", { name: "Workouts" });
  const expanded = (await tab.boundingBox())!;
  // Keep this check independent of how many workouts the demo seeds.
  await page.addStyleTag({ content: "body { min-height: 200vh; }" });
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(async () => (await tab.boundingBox())!.height).toBe(44);
  const compact = (await tab.boundingBox())!;
  expect(compact.width).toBeLessThan(expanded.width);
  expect(compact.width).toBeGreaterThanOrEqual(44);
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect
    .poll(async () => (await tab.boundingBox())!.width)
    .toBe(compact.width);
  await page.mouse.move(180, 300);
  await page.mouse.wheel(0, -80);
  await expect
    .poll(async () => (await tab.boundingBox())!.height)
    .toBe(expanded.height);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.mouse.wheel(0, 80);
  await expect.poll(async () => (await tab.boundingBox())!.height).toBe(44);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect
    .poll(async () => (await tab.boundingBox())!.height)
    .toBe(expanded.height);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(async () => (await tab.boundingBox())!.height).toBe(44);
  expect(
    await tab.evaluate(
      (element) => getComputedStyle(element).transitionProperty,
    ),
  ).toBe("none");
  await nav.getByRole("link", { name: "Exercises" }).click();
  await expect(page).toHaveURL(/\/exercises/);
  await expect(nav.getByRole("link", { name: "Exercises" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});
