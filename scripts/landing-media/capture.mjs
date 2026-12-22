import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildSeed } from "./seed.mjs";

const origin = "https://fittrack.invalid";
const dist = path.resolve(import.meta.dirname, "../../client/dist");
const now = new Date("2026-10-05T18:00:00Z");
const viewport = { width: 390, height: 844 };

// Serve the caller's build directly. No development server, accounts, or API.
async function localBuild(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin || url.pathname.startsWith("/api/")) return route.abort();
  const file = path.join(dist, url.pathname);
  if (!file.startsWith(dist + path.sep)) return route.abort();
  const exists = await stat(file).catch(() => null);
  return route.fulfill({ path: exists?.isFile() ? file : path.join(dist, "index.html") });
}

async function log(page, shot) {
  await page.goto(origin + "/workouts/new");
  const button = (name) => page.getByRole("button", { name });
  await page.getByRole("link", { name: /add exercise/i }).click();
  const bench = button(/bench press/i).first();
  await shot("choose", bench);
  await bench.click();
  // The editor appears before Recent Sets resolves. Don't capture the fallback.
  await page
    .getByRole("link", { name: /Sun \d+\/\d+\/\d+/ })
    .first()
    .waitFor();
  const edit = button(/^edit next set$/i);
  await shot("ready", edit);
  await edit.click();
  const dialog = page.getByRole("dialog");
  const weight = dialog.getByRole("spinbutton", { name: /weight/i });
  const reps = dialog.getByRole("spinbutton", { name: /reps/i });
  await shot("edit", weight);
  await weight.fill("195");
  await reps.fill("5");
  await reps.blur();
  const update = button(/^update set$/i);
  await shot("filled", update);
  await update.click();
  await dialog.waitFor({ state: "hidden" });
  const start = button(/^start set$/i);
  await shot("loaded", start);
  await start.click();
  const finish = button(/^finish set$/i);
  await finish.waitFor();
  for (const second of [0, 1, 2]) {
    await page.clock.setFixedTime(new Date(+now + second * 1000));
    await page
      .getByLabel("Workout time")
      .filter({ hasText: `0:0${second}` })
      .waitFor();
    await shot("active" + second, second === 2 ? finish : undefined);
  }
  await finish.click();
  await button(/^edit set 1$/i)
    .filter({ hasText: "195 lb × 5 reps" })
    .waitFor();
  await page.getByText("1:30 left").waitFor();
  await shot("rest");
  await page.clock.setFixedTime(new Date(+now + 3000));
  await page.getByText("1:29 left").waitFor();
  await shot("rest1");
}

async function repeat(page, shot) {
  await page.goto(origin + "/workouts");
  const last = page.getByRole("link", { name: /upper body/i }).first();
  await shot("workouts", last);
  await last.click();
  const copy = page.getByRole("button", { name: /^repeat$/i });
  await shot("session", copy);
  await copy.click();
  const notes = page.getByRole("button", { name: /show last workout note/i });
  await page.getByRole("button", { name: /bench press: 4 sets/i }).waitFor();
  await page.getByText("Workout copied into a new draft").waitFor({ state: "hidden" });
  await shot("draft", notes);
  await notes.click();
  await page.getByText(/try 195 next time/i).waitFor();
  await shot("notes", undefined, [page.getByRole("button", { name: /^save$/i })]);
}

async function review(page, shot) {
  await page.goto(origin + "/analytics");
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  await page.getByRole("img", { name: "Contribution Graph" }).waitFor();
  await heading("Daily Volume").waitFor();
  // The pinned Y-axis is decorative. Wait for data in the interactive plot instead.
  await page
    .locator("section")
    .filter({ has: heading("Workout Volume") })
    .getByRole("application")
    .locator(".recharts-bar-rectangle path:visible")
    .first()
    .waitFor();
  // The final scroll also reveals the top of Exercise Progress.
  await page.getByRole("status", { name: "Loading exercise metrics" }).waitFor({ state: "hidden" });
  await shot("analytics", undefined, [heading("Activity"), heading("Workout Volume")]);
}

/** Capture the real guest flow, with geometry measured in CSS pixels. */
export async function capture(browser, scene, theme, dir) {
  await mkdir(dir, { recursive: true });
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: theme,
    reducedMotion: "reduce",
    timezoneId: "UTC",
    locale: "en-US",
    serviceWorkers: "block",
  });
  const geometry = {};
  const errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(e));
  try {
    await page.route("**/*", localBuild);
    await page.clock.setFixedTime(now);
    await page.addInitScript(
      ({ seed, theme }) => {
        for (const [key, value] of Object.entries(seed))
          localStorage.setItem(key, JSON.stringify(value));
        localStorage.setItem("vite-ui-theme", theme);
      },
      { seed: buildSeed(now, { includeOlderHistory: scene === "review" }), theme },
    );

    async function shot(name, target, landmarks = []) {
      await target?.scrollIntoViewIfNeeded();
      await page.evaluate(() => document.fonts.ready);
      await page
        .getByText(/^Loading\b/i)
        .first()
        .waitFor({ state: "hidden" });
      const fullPage = landmarks.length > 0;
      // Let the app complete layout before capturing both the pixels and tap.
      await page.screenshot({
        path: path.join(dir, name + ".png"),
        fullPage,
        animations: "disabled",
        caret: "hide",
      });
      const frame = {};
      if (target) {
        const box = await target.boundingBox();
        if (!box) throw new Error(`Missing target for ${name}`);
        const x = Math.round(box.x + box.width / 2),
          y = Math.round(box.y + box.height / 2);
        if (x < 0 || x >= viewport.width || y < 0 || y >= viewport.height)
          throw new Error(`Offscreen target for ${name}`);
        frame.tap = { x, y };
      }
      if (fullPage) {
        frame.offsets = await Promise.all(
          landmarks.map((mark) =>
            mark.evaluate((el) =>
              Math.min(
                document.documentElement.scrollHeight - innerHeight,
                Math.round(el.getBoundingClientRect().top + scrollY - innerHeight * 0.12),
              ),
            ),
          ),
        );
      }
      geometry[name] = frame;
    }
    await { log, repeat, review }[scene](page, shot);
    if (errors.length) throw new AggregateError(errors, "Guest app failed during capture");
    await writeFile(path.join(dir, "geometry.json"), JSON.stringify(geometry));
  } finally {
    await page.context().close();
  }
}
