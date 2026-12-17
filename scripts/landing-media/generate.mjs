import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { capture } from "./capture.mjs";
import { render, scenes } from "./render.mjs";

const [mode, ...selection] = process.argv.slice(2);
const names = selection.length ? [...new Set(selection)] : Object.keys(scenes);
if (
  !["generate", "render", "publish"].includes(mode) ||
  names.some((name) => !Object.hasOwn(scenes, name))
) {
  throw new Error("Usage: node generate.mjs generate|render|publish [log|repeat|review ...]");
}
const root = path.resolve(import.meta.dirname, "../..");
const workspace = path.join(root, ".worktree/landing-media");
const output = path.join(workspace, "output");
const destination = path.join(root, "client/public/media/how-it-works");
const reviewFile = path.join(workspace, "review.html");
const clips = names.flatMap((scene) =>
  ["dark", "light"].map((theme) => ({ scene, theme, key: `${scene}-${theme}` })),
);

async function generate(temp) {
  const browser = mode === "generate" ? await chromium.launch() : null;
  try {
    for (const { scene, theme, key } of clips) {
      console.log(`Preparing ${key}`);
      const input = path.join(workspace, "captures", key);
      if (browser) {
        const fresh = path.join(temp, "capture-" + key);
        await capture(browser, scene, theme, fresh);
        await mkdir(path.dirname(input), { recursive: true });
        await rm(input, { recursive: true, force: true });
        await rename(fresh, input);
      }
      await render(scene, input, path.join(temp, key));
    }
  } finally {
    await browser?.close();
  }
  await mkdir(output, { recursive: true });
  for (const { key } of clips)
    for (const ext of ["mp4", "webp"]) {
      const file = key + "." + ext;
      await rename(path.join(temp, file), path.join(output, file));
    }
}

// Build review and publication from the same bytes. A partial run, mismatched
// selection, or edits after review must not replace the checked-in assets.
async function reviewOrPublish() {
  const files = new Map();
  const cards = [];
  for (const { key } of clips) {
    const image = await readFile(path.join(output, key + ".webp"));
    const video = await readFile(path.join(output, key + ".mp4"));
    files.set(key + ".webp", image);
    files.set(key + ".mp4", video);
    cards.push(
      `<article><h2>${key} · ${Math.round(video.length / 1000)} kB</h2><video controls muted playsinline preload="none" poster="data:image/webp;base64,${image.toString("base64")}" src="data:video/mp4;base64,${video.toString("base64")}"></video></article>`,
    );
  }
  const template = await readFile(path.join(import.meta.dirname, "review.html"), "utf8");
  const review = template.replace("<!-- clips -->", cards.join("\n"));
  if (mode !== "publish") {
    await writeFile(reviewFile, review);
    console.log(`Review ${reviewFile} before running bun run media:publish ${selection.join(" ")}`);
    return;
  }
  if (review !== (await readFile(reviewFile, "utf8")))
    throw new Error("Review does not match this selection. Render and inspect it again.");
  for (const [file, bytes] of files) await writeFile(path.join(destination, file), bytes);
  console.log(`Published ${files.size} files to ${destination}. Rebuild before previewing.`);
}

await mkdir(workspace, { recursive: true });
const lock = path.join(workspace, "running");
try {
  await mkdir(lock);
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  throw new Error(
    `Another media command is running. If interrupted, see scripts/landing-media/README.md before removing ${lock}.`,
  );
}
try {
  if (mode !== "publish") {
    await rm(reviewFile, { force: true });
    const temp = await mkdtemp(path.join(lock, "render-"));
    await generate(temp);
  }
  await reviewOrPublish();
} finally {
  await rm(lock, { recursive: true, force: true });
}
