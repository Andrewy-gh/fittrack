import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

test("publish reports installed media after backup cleanup fails and succeeds after recovery", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "landing-media-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scripts = path.join(root, "scripts", "landing-media");
  const playwright = path.join(scripts, "node_modules", "playwright");
  const workspace = path.join(root, ".worktree", "landing-media");
  const output = path.join(workspace, "output");
  const destination = path.join(root, "client", "public", "media", "how-it-works");
  const backup = path.join(workspace, "previous-how-it-works");
  await Promise.all(
    [playwright, output, destination].map((dir) => mkdir(dir, { recursive: true })),
  );
  for (const file of ["generate.mjs", "capture.mjs", "render.mjs", "seed.mjs", "review.html"]) {
    await copyFile(path.join(import.meta.dirname, file), path.join(scripts, file));
  }
  // Publishing uses the saved review and never launches the browser.
  await writeFile(path.join(playwright, "package.json"), '{"type":"module","exports":"./index.js"}');
  await writeFile(
    path.join(playwright, "index.js"),
    'export const chromium = { launch() { throw new Error("Unexpected browser launch"); } };',
  );
  const preload = path.join(root, "fail-cleanup.mjs");
  await writeFile(preload, `
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs/promises";
const rm = fs.rm;
fs.rm = async (target, options) => {
  if (target === ${JSON.stringify(backup)}) throw new Error("forced backup cleanup failure");
  return rm(target, options);
};
syncBuiltinESMExports();
`);

  const template = await readFile(path.join(scripts, "review.html"), "utf8");
  const prepareReview = async (version) => {
    const cards = [];
    for (const key of ["log-dark", "log-light"]) {
      const image = Buffer.from(`${version} ${key} poster`);
      const video = Buffer.from(`${version} ${key} clip`);
      await writeFile(path.join(output, key + ".webp"), image);
      await writeFile(path.join(output, key + ".mp4"), video);
      cards.push(
        `<article><h2>${key} · 0 kB</h2><video controls muted playsinline preload="none" poster="data:image/webp;base64,${image.toString("base64")}" src="data:video/mp4;base64,${video.toString("base64")}"></video></article>`,
      );
    }
    await writeFile(
      path.join(workspace, "review.html"),
      template.replace("<!-- clips -->", cards.join("\n")),
    );
  };
  const publish = (...nodeArgs) =>
    spawnSync(process.execPath, [...nodeArgs, path.join(scripts, "generate.mjs"), "publish", "log"], {
      cwd: root,
      encoding: "utf8",
    });

  await writeFile(path.join(destination, "log-dark.mp4"), "original clip");
  await prepareReview("first");
  const first = publish("--import", pathToFileURL(preload).href);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /Published 4 files/);
  assert.ok(first.stderr.includes(`Installed ${destination}`), first.stderr);
  assert.ok(first.stderr.includes(backup), first.stderr);
  assert.match(first.stderr, /Verify the installed files, then remove the leftover backup/);
  assert.match(first.stderr, /forced backup cleanup failure/);
  assert.equal(await readFile(path.join(destination, "log-dark.mp4"), "utf8"), "first log-dark clip");
  assert.equal(await readFile(path.join(backup, "log-dark.mp4"), "utf8"), "original clip");

  await prepareReview("second");
  const blocked = publish();
  assert.equal(blocked.status, 1, blocked.stderr);
  assert.match(blocked.stderr, /Backup already exists/);
  assert.ok(blocked.stderr.includes(backup), blocked.stderr);
  assert.equal(await readFile(path.join(destination, "log-dark.mp4"), "utf8"), "first log-dark clip");
  assert.equal(await readFile(path.join(backup, "log-dark.mp4"), "utf8"), "original clip");

  await rm(backup, { recursive: true });
  const second = publish();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /Published 4 files/);
  assert.equal(second.stderr, "");
  assert.equal(await readFile(path.join(destination, "log-dark.mp4"), "utf8"), "second log-dark clip");
  await assert.rejects(readFile(path.join(backup, "log-dark.mp4")), { code: "ENOENT" });
});
