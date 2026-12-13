import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { ExercisecatalogEntry } from "../../../src/client";
import mappings from "../../../src/features/exercises/demonstrations.json" with { type: "json" };

test.skip(
  process.env.VITE_ENABLE_EXERCISE_ANIMATIONS !== "true",
  "Requires the opt-in animation build",
);
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
});

test("the demonstration is optional, interactive and released on navigation", async ({
  page,
}) => {
  await page.goto("/exercises");
  await page.getByText("Deadlift", { exact: true }).first().click();
  const toggle = page.getByRole("button", { name: "Exercise demonstration" });
  const view = page.getByRole("img", { name: /barbell deadlift movement/i });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(view).toHaveCount(0);
  await toggle.click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  const canvas = view.locator("canvas");
  await expect(canvas).toBeVisible();
  const first = await canvas.screenshot();
  await expect
    .poll(async () => first.equals(await canvas.screenshot()))
    .toBe(false);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "0.5× speed" }).click();
  await expect(
    page.getByRole("button", { name: "0.5× speed" }),
  ).toHaveAttribute("aria-pressed", "true");
  const still = await canvas.screenshot();
  const controls = page.getByRole("group", { name: "Camera controls" });
  for (const [name, original] of [
    ["Zoom in", false],
    ["Zoom out", true],
    ["Side", false],
    ["Reset view", true],
  ] as const) {
    await controls.getByRole("button", { name, exact: true }).press("Enter");
    await expect
      .poll(async () => still.equals(await canvas.screenshot()))
      .toBe(original);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await canvas.dragTo(canvas, {
    sourcePosition: { x: 75, y: 95 },
    targetPosition: { x: 230, y: 135 },
  });
  await expect
    .poll(async () => still.equals(await canvas.screenshot()))
    .toBe(false);
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect
    .poll(async () => still.equals(await canvas.screenshot()))
    .toBe(true);
  await page.getByRole("button", { name: "Guest user menu" }).click();
  await page.getByRole("menuitem", { name: "Dark" }).click();
  await expect
    .poll(async () => still.equals(await canvas.screenshot()))
    .toBe(false);
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.mouse.move(6, 540);
  await page.mouse.wheel(0, 650);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  const context = await canvas.evaluateHandle((node) =>
    node instanceof HTMLCanvasElement ? node.getContext("webgl2") : null,
  );
  await toggle.click();
  await expect(canvas).toHaveCount(0);
  await expect
    .poll(() => context.evaluate((gl) => gl?.isContextLost()))
    .toBe(true);
  await context.dispose();
  await toggle.click();
  await expect(canvas).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Exercises", exact: true }),
  ).toBeVisible();
  await expect(page.locator("canvas")).toHaveCount(0);
});

test("reduced motion starts paused and changing the preference pauses playback", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/exercises/1");
  await page.getByRole("button", { name: "Exercise demonstration" }).click();
  const play = page.getByRole("button", { name: "Play", exact: true });
  await play.click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Let Chromium dispatch the first change before switching back. Two updates in
  // the same rendering step can coalesce into no media query change at all.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(play).toBeVisible();
});

test("each mapped catalog ID opens its own clip and an unclassified name has no player", async ({
  page,
}) => {
  test.setTimeout(90000);
  const catalog: ExercisecatalogEntry[] = JSON.parse(
    await readFile("../server/internal/exercisecatalog/catalog.json", "utf8"),
  );
  const entries = catalog.filter((item) => Object.hasOwn(mappings, item.id));
  await page.goto("/exercises/3");
  const toggle = page.getByRole("button", { name: "Exercise demonstration" });
  await expect(toggle).toBeVisible();
  await page.evaluate((items) => {
    const key = "fittrack-demo-exercises";
    const seed = JSON.parse(localStorage.getItem(key) ?? "[]")[0];
    const exercises = items.map((catalog, index) => ({
      ...seed,
      id: index + 10,
      name: "Custom name",
      catalog,
    }));
    localStorage.setItem(
      key,
      JSON.stringify([
        ...exercises,
        { ...seed, id: 9, name: "Deadlift", catalog: undefined },
      ]),
    );
  }, entries);
  await page.goto("/exercises/9");
  await expect(page.getByRole("heading", { name: "Deadlift" })).toBeVisible();
  await expect(toggle).toHaveCount(0);
  const clips = new Map(Object.entries(mappings));
  for (const [index, entry] of entries.entries()) {
    await page.goto("/exercises/" + (index + 10));
    const request = page.waitForRequest((req) =>
      new URL(req.url()).pathname.endsWith(".eae"),
    );
    await toggle.click();
    expect((await request).url()).toContain("/" + clips.get(entry.id) + "-");
    await expect(
      page
        .getByRole("img", { name: entry.name + " movement demonstration" })
        .locator("canvas"),
    ).toBeVisible();
  }
});

for (const failure of ["initialization", "frame", "upload"] as const) {
  test(`a failed WebGL ${failure} releases the context and supports retry`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((stage) => {
      const gl = WebGL2RenderingContext.prototype;
      const create = gl.createProgram;
      let count = 0;
      gl.createProgram = function () {
        if (++count === 2) {
          gl.createProgram = create;
          this.canvas.addEventListener("webglcontextlost", () => {
            document.body.dataset.released = "yes";
          });
          if (stage === "initialization")
            throw new Error("Simulated program allocation failure");
          if (stage === "upload") {
            // Clip geometry is uploaded after the player attaches its canvas.
            const readError = gl.getError;
            gl.getError = function () {
              if (
                this.canvas instanceof HTMLCanvasElement &&
                this.canvas.isConnected
              ) {
                gl.getError = readError;
                return this.OUT_OF_MEMORY;
              }
              return readError.call(this);
            };
            return create.call(this);
          }
          const draw = gl.drawElements;
          gl.drawElements = function () {
            gl.drawElements = draw;
            throw new Error("Simulated drawing failure");
          };
        }
        return create.call(this);
      };
    }, failure);
    await page.goto("/exercises/3");
    await page.getByRole("button", { name: "Exercise demonstration" }).click();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-released", "yes");
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("non-throwing GL errors during playback offer a fresh player", async ({
  page,
}) => {
  await page.goto("/exercises/3");
  await page.getByRole("button", { name: "Exercise demonstration" }).click();
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await expect(pause).toBeVisible();
  await page.locator("canvas").evaluate((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("No canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) throw new Error("No WebGL");
    // A negative count sets GL INVALID_VALUE without throwing JavaScript.
    const draw = gl.drawElements.bind(gl);
    gl.drawElements = (mode, _count, type, offset) =>
      draw(mode, -1, type, offset);
  });
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(pause).toBeVisible();
});

test("context loss offers recovery or a fresh player at normal speed", async ({
  page,
}) => {
  await page.goto("/exercises/3");
  await page.getByRole("button", { name: "Exercise demonstration" }).click();
  const slow = page.getByRole("button", { name: "0.5× speed" });
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  const retry = page.getByRole("button", { name: "Retry" });
  await slow.press("Enter");
  const toggle = page.getByRole("button", { name: "Exercise demonstration" });
  const extension = await page.locator("canvas").evaluateHandle((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("No canvas");
    const ext = canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context");
    if (!ext) throw new Error("WebGL loss simulation missing");
    return ext;
  });
  await extension.evaluate((ext) => ext.loseContext());
  await expect(retry).toBeVisible();
  await expect.soft(toggle).toBeFocused();
  await expect(pause).toHaveCount(0);
  await retry.focus();
  await extension.evaluate((ext) => ext.restoreContext());
  await expect(pause).toBeVisible();
  await expect.soft(toggle).toBeFocused();
  await expect(slow).toHaveAttribute("aria-pressed", "true");
  const retired = await page.locator("canvas").evaluateHandle((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("No canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) throw new Error("No WebGL");
    return {
      gl,
      restored: new Promise<void>((resolve) =>
        canvas.addEventListener("webglcontextrestored", () => resolve(), {
          once: true,
        }),
      ),
    };
  });
  await extension.evaluate((ext) => ext.loseContext());
  await retry.press("Enter");
  await expect(pause).toBeVisible();
  await expect.soft(toggle).toBeFocused();
  await expect(slow).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("canvas")).toHaveCount(1);
  await extension.evaluate((ext) => ext.restoreContext());
  expect(
    await retired.evaluate(async (old) => {
      await old.restored;
      return old.gl.isContextLost();
    }),
  ).toBe(true);
  await retired.dispose();
  await extension.dispose();
});

test("a failed clip can be retried without blocking workout details", async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({ baseURL, serviceWorkers: "block" });
  try {
    await page.route("**/*.eae", (route) => route.abort(), { times: 1 });
    await page.goto("/exercises/2");
    await page.getByRole("button", { name: "Exercise demonstration" }).click();
    await expect(page.getByText(/demonstration couldn’t load/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Edit", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
  } finally {
    await page.close();
  }
});

test("an unvisited demo plays after the production worker installs and the network goes offline", async ({
  page,
  context,
}) => {
  test.skip(
    !process.env.CI && process.env.E2E_FRONTEND_MODE !== "preview",
    "Requires production Workbox",
  );
  await page.goto("/exercises");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  await page.goto("/exercises/5");
  await page.getByRole("button", { name: "Exercise demonstration" }).click();
  const view = page.getByRole("img", { name: /pullups movement/i });
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  const first = await view.screenshot();
  await expect
    .poll(async () => first.equals(await view.screenshot()))
    .toBe(false);
});
