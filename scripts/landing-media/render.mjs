import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/** Times in source seconds. The landing page and review both play at 0.65×. */
export const scenes = {
  log: {
    duration: 7.5,
    poster: 6.9,
    shots: {
      choose: 0,
      ready: 0.88,
      edit: 1.68,
      filled: 2.62,
      loaded: 3.38,
      active0: 4.13,
      active1: 4.78,
      active2: 5.43,
      rest: 5.94,
      rest1: 6.59,
    },
  },
  repeat: {
    duration: 8,
    poster: 7.5,
    shots: { workouts: 0, session: 1.25, draft: 2.9, notes: 4.15 },
    pans: [{ start: 5.45, duration: 1.3 }],
  },
  review: {
    duration: 7,
    poster: 0.6,
    shots: { analytics: 0 },
    pans: [
      { start: 1.25, duration: 1.35 },
      { start: 4, duration: 1.2 },
    ],
  },
};
const root = import.meta.dirname;
const modules = path.join(root, "node_modules");

/** Render a local HTML stage. Only the MP4 and poster leave the workspace. */
export async function render(scene, input, stage) {
  const { shots, duration, poster, pans = [] } = scenes[scene];
  const geometry = JSON.parse(await readFile(path.join(input, "geometry.json"), "utf8"));
  await mkdir(stage, { recursive: true });
  const frames = [];
  const images = [];
  for (const [name, at] of Object.entries(shots)) {
    const { tap, offsets = [] } = geometry[name];
    const moves = offsets.map((offset, i) => {
      if (!Number.isFinite(offset) || offset <= 0 || !pans[i])
        throw new Error(`Invalid scroll in ${name}`);
      return { ...pans[i], offset };
    });
    frames.push({ at, tap, pans: moves });
    images.push(`<img class="shot" src="${name}.png" alt="">`);
    await copyFile(path.join(input, name + ".png"), path.join(stage, name + ".png"));
  }
  const template = await readFile(path.join(root, "scene.html"), "utf8");
  await writeFile(
    path.join(stage, "index.html"),
    template
      .replace("{{duration}}", String(duration))
      .replace("<!-- shots -->", images.join("\n"))
      .replace("{{frames}}", JSON.stringify(frames)),
  );
  await copyFile(path.join(modules, "gsap/dist/gsap.min.js"), path.join(stage, "gsap.min.js"));
  const video = stage + ".mp4";
  execFileSync(
    process.execPath,
    [
      path.join(modules, "hyperframes/bin/hyperframes.mjs"),
      "render",
      stage,
      "--output",
      video,
      "--fps",
      "60",
      "--crf",
      "22",
      "--workers",
      "2",
      "--no-browser-gpu",
      "--no-best-effort",
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        HYPERFRAMES_BROWSER_PATH: chromium.executablePath(),
        HYPERFRAMES_NO_AUTO_INSTALL: "1",
        HYPERFRAMES_NO_UPDATE_CHECK: "1",
        HYPERFRAMES_NO_TELEMETRY: "1",
        HYPERFRAMES_NO_OPTIONAL_INSTALL: "1",
        HYPERFRAMES_NO_ORPHAN_CLEANUP: "1",
        HYPERFRAMES_NO_CAPTURE_DOTENV: "1",
        HYPERFRAMES_GSAP_VENDOR_DIR: path.join(modules, "gsap/dist"),
        PRODUCER_FORCE_SCREENSHOT: "true",
        PRODUCER_ENABLE_STREAMING_ENCODE: "false",
      },
    },
  );
  const { streams } = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", video], {
      encoding: "utf8",
    }),
  );
  const [stream] = streams;
  if (
    streams.length !== 1 ||
    stream.codec_name !== "h264" ||
    stream.width !== 780 ||
    stream.height !== 1688 ||
    stream.pix_fmt !== "yuv420p" ||
    stream.avg_frame_rate !== "60/1" ||
    Number(stream.nb_frames) !== duration * 60
  )
    throw new Error(`Unexpected output: ${video}`);
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-ss",
      String(poster),
      "-i",
      video,
      "-frames:v",
      "1",
      "-c:v",
      "libwebp",
      "-quality",
      "84",
      stage + ".webp",
    ],
    { stdio: "inherit" },
  );
}
