import { execFileSync } from "node:child_process";
import { cp, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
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

const lock = path.join(workspace, "running");
const cache = path.join(workspace, "captures");

// Prepare a private copy including unselected scenes. Keep the original outside
// scratch until the replacement succeeds, even if rollback itself is interrupted.
async function replaceGroup(directory, prepare) {
  const next = path.join(lock, "next");
  const backup = path.join(workspace, "previous-" + path.basename(directory));
  if (!(await lstat(directory)).isDirectory()) throw new Error(`Not a directory: ${directory}`);
  const existingBackup = await lstat(backup).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existingBackup) {
    throw new Error(
      `Backup already exists at ${backup}. Verify the files in ${directory}, then remove the leftover backup before retrying.`,
    );
  }
  await cp(directory, next, { recursive: true, verbatimSymlinks: true });
  await prepare(next);
  await rename(directory, backup);
  try {
    await rename(next, directory);
  } catch (error) {
    await rename(backup, directory);
    throw error;
  }
  try {
    await rm(backup, { recursive: true });
  } catch (error) {
    console.warn(
      `Installed ${directory}. Could not remove backup ${backup}: ${error.message}\n` +
        "Verify the installed files, then remove the leftover backup before replacing this group again.",
    );
  }
}

async function generate() {
  if (mode === "generate") {
    execFileSync("bun", ["run", "build"], { cwd: path.join(root, "client"), stdio: "inherit" });
    await mkdir(cache, { recursive: true });
    await replaceGroup(cache, async (next) => {
      const browser = await chromium.launch();
      try {
        for (const { scene, theme, key } of clips) {
          const input = path.join(next, key);
          await rm(input, { recursive: true, force: true });
          await capture(browser, scene, theme, input);
        }
      } finally {
        await browser.close();
      }
    });
  }
  for (const { scene, key } of clips) {
    console.log(`Rendering ${key}`);
    await render(scene, path.join(cache, key), path.join(lock, key));
  }
  await mkdir(output, { recursive: true });
  for (const { key } of clips)
    for (const ext of ["mp4", "webp"]) {
      const file = key + "." + ext;
      await rename(path.join(lock, file), path.join(output, file));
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
  await replaceGroup(destination, async (next) => {
    for (const [file, bytes] of files) {
      const target = path.join(next, file);
      await rm(target, { force: true });
      await writeFile(target, bytes, { flag: "wx" });
    }
  });
  console.log(`Published ${files.size} files to ${destination}. Rebuild before previewing.`);
}

await mkdir(workspace, { recursive: true });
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
    await generate();
  }
  await reviewOrPublish();
} finally {
  await rm(lock, { recursive: true, force: true });
}
