#!/usr/bin/env node
// Optional README-only artifacts from the published landing clips.
// With the production preview running: bun run media:readme
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.CAPTURE_BASE_URL ?? "http://127.0.0.1:5173";
const CLIP_DIR = path.resolve(__dirname, "../public/media/how-it-works");
const README_DIR = path.resolve(__dirname, "../../docs/media");
const THEMES = ["light", "dark"];
// Records CDP screencast frames (only emitted when pixels change) and keeps
// their timestamps so ffmpeg can rebuild real-time playback.
async function startScreencast(page) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ data, t: metadata.timestamp });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: page.viewportSize().width * 2,
    maxHeight: page.viewportSize().height * 2,
  });
  return async () => {
    const end = Date.now() / 1000;
    await cdp.send("Page.stopScreencast");
    await cdp.detach();
    return { frames, end };
  };
}

function ffmpeg(args) {
  const res = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args], {
    stdio: "inherit",
  });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${args.join(" ")}`);
}

async function encodeClip({ frames, end }, outBase, width) {
  if (frames.length < 2)
    throw new Error(`only ${frames.length} frames captured`);
  const dir = await mkdtemp(path.join(tmpdir(), "fittrack-clip-"));
  const lines = [];
  for (let i = 0; i < frames.length; i++) {
    const file = path.join(dir, `f${String(i).padStart(5, "0")}.jpg`);
    await writeFile(file, Buffer.from(frames[i].data, "base64"));
    const next = i + 1 < frames.length ? frames[i + 1].t : end;
    lines.push(
      `file '${file.replaceAll("\\", "/")}'`,
      `duration ${Math.max(0.001, next - frames[i].t).toFixed(3)}`,
    );
  }
  lines.push(lines.at(-2)); // concat demuxer needs the last file repeated
  const list = path.join(dir, "list.txt");
  await writeFile(list, lines.join("\n"));

  ffmpeg([
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-vf",
    `fps=30,scale=${width}:-2:flags=lanczos,format=yuv420p`,
    "-c:v",
    "libx264",
    "-crf",
    "26",
    "-preset",
    "slow",
    "-tune",
    "animation",
    "-movflags",
    "+faststart",
    "-an",
    `${outBase}.mp4`,
  ]);

  await rm(dir, { recursive: true, force: true });
}

const pause = (page, ms) => page.waitForTimeout(ms);

async function smoothScroll(page, by, ms) {
  await page.evaluate(
    ({ by, ms }) =>
      new Promise((resolve) => {
        const start = scrollY;
        const t0 = performance.now();
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
        const step = (now) => {
          const p = Math.min(1, (now - t0) / ms);
          scrollTo(0, start + by * ease(p));
          if (p < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      }),
    { by, ms },
  );
}

// ---------- README artifacts ----------

async function captureReadmeScreens() {
  await mkdir(README_DIR, { recursive: true });
  for (const theme of THEMES) {
    const inputs = ["log", "repeat", "review"].map((n) =>
      path.join(CLIP_DIR, `${n}-${theme}.webp`),
    );
    const bg = theme === "dark" ? "0x0d1117" : "0xffffff";
    // Three posters side by side with gutters, on GitHub's page background.
    ffmpeg([
      ...inputs.flatMap((f) => ["-i", f]),
      "-filter_complex",
      `[0]pad=iw+48:ih+48:24:24:color=${bg}[a];[1]pad=iw+48:ih+48:24:24:color=${bg}[b];[2]pad=iw+48:ih+48:24:24:color=${bg}[c];[a][b][c]hstack=inputs=3,scale=1200:-2:flags=lanczos`,
      "-frames:v",
      "1",
      path.join(README_DIR, `app-screens-${theme}.png`),
    ]);
  }
  console.log("  docs/media/app-screens-{light,dark}.png");
}

// Records the landing page's scroll story on desktop and turns it into a GIF.
async function captureLandingGif(browser) {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 760 },
    colorScheme: "dark",
  });
  await context.addInitScript(() =>
    localStorage.setItem("vite-ui-theme", "dark"),
  );
  // The preview serves dist/, which holds whatever clips existed at build
  // time. Override them with the latest published clips.
  await context.route("**/media/how-it-works/*", (route) => {
    const file = path.basename(new URL(route.request().url()).pathname);
    return route.fulfill({ path: path.join(CLIP_DIR, file) });
  });
  const page = await context.newPage();
  await page.goto(BASE_URL + "/");
  const section = page.getByRole("region", { name: "How it works" });
  await section.waitFor();
  // Page-y of each step's center, so the scroll parks each one mid-screen.
  const centers = await section
    .getByRole("heading", { level: 3 })
    .evaluateAll((headings) =>
      headings.map((heading) => {
        const rect = heading.closest("li").getBoundingClientRect();
        return rect.top + scrollY + rect.height / 2 - innerHeight / 2;
      }),
    );
  await page.evaluate((y) => scrollTo(0, y), centers[0]);
  await pause(page, 1500);
  const stop = await startScreencast(page);
  await pause(page, 4200);
  for (const y of centers.slice(1)) {
    const from = await page.evaluate(() => scrollY);
    await smoothScroll(page, y - from, 1300);
    await pause(page, 4200);
  }
  const recording = await stop();
  await context.close();

  const dir = await mkdtemp(path.join(tmpdir(), "fittrack-gif-"));
  const mp4 = path.join(dir, "landing");
  await encodeClip(recording, mp4, 900);
  ffmpeg([
    "-i",
    `${mp4}.mp4`,
    "-vf",
    "crop=iw:ih-60:0:60,fps=10,scale=900:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    path.join(README_DIR, "how-it-works.gif"),
  ]);
  await rm(dir, { recursive: true, force: true });
  console.log("  docs/media/how-it-works.gif");
}

const browser = await chromium.launch();
try {
  const res = await fetch(BASE_URL).catch(() => null);
  if (!res?.ok)
    throw new Error(
      `No app at ${BASE_URL}. Run "bun run build && bun run serve:test" first.`,
    );
  await captureReadmeScreens();
  await captureLandingGif(browser);
} finally {
  await browser.close();
}
