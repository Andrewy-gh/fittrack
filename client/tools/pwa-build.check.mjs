import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const buildDirectory = resolve(process.env.FITTRACK_PWA_BUILD_DIR || "dist");
const origin = "https://fittrack.example";

test("production delivers one manifest at the installed app's existing URL", async () => {
  const html = await readFile(resolve(buildDirectory, "index.html"), "utf8");
  const { document } = new JSDOM(html).window;
  const links = [...document.querySelectorAll('link[rel~="manifest"]')];
  assert.equal(
    links.length,
    1,
    "the browser must have one authoritative manifest",
  );
  const manifestUrl = new URL(links[0].getAttribute("href"), origin);
  assert.equal(manifestUrl.href, `${origin}/manifest.json`);

  const manifest = JSON.parse(
    await readFile(resolve(buildDirectory, "manifest.json"), "utf8"),
  );
  const startUrl = new URL(manifest.start_url, manifestUrl);
  const scope = manifest.scope
    ? new URL(manifest.scope, manifestUrl)
    : new URL(".", startUrl);
  const id = new URL(manifest.id || startUrl.href, startUrl);
  assert.equal(startUrl.href, `${origin}/`);
  assert.equal(scope.href, `${origin}/`);
  assert.equal(id.href, `${origin}/`);
  assert.equal(manifest.name, "FitTrack - Track Your Workouts");
  assert.equal(manifest.short_name, "FitTrack");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#f9f9f9");
  assert.equal(manifest.background_color, "#f9f9f9");

  for (const link of document.querySelectorAll(
    'link[rel~="icon"], link[rel="apple-touch-icon"]',
  )) {
    const href = new URL(link.getAttribute("href"), origin).href;
    assert.ok(
      manifest.icons.some(
        (icon) => new URL(icon.src, manifestUrl).href === href,
      ),
      `manifest retains the page's icon variant: ${href}`,
    );
  }
  document.defaultView.close();

  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512"));
  for (const icon of manifest.icons) {
    const url = new URL(icon.src, manifestUrl);
    assert.equal(url.origin, origin, "install icons remain same-origin");
    const path = resolve(
      buildDirectory,
      `.${decodeURIComponent(url.pathname)}`,
    );
    assert.ok(path.startsWith(`${buildDirectory}${sep}`));
    const bytes = await readFile(path);
    if (icon.type === "image/png") {
      assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(
        `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`,
        icon.sizes,
      );
    } else if (icon.type === "image/svg+xml") {
      assert.match(bytes.toString(), /<svg\b/);
    } else {
      assert.equal(icon.type, "image/x-icon");
      assert.equal(bytes.subarray(0, 4).toString("hex"), "00000100");
    }
  }
});

test("production service worker omits the legacy provider GET cache route", async () => {
  const worker = await readFile(resolve(buildDirectory, "sw.js"), "utf8");
  assert.ok(
    worker.includes(String.raw`^\/handler\/`),
    "OAuth navigation must reach the server even with FitTrack installed",
  );
  // Workbox serializes the URL pattern as a RegExp literal in the generated worker.
  assert.ok(
    !worker.includes(String.raw`^https:\/\/api\.`),
    "the broad HTTPS api.* route must not be registered",
  );
  assert.ok(
    !worker.includes("api-cache"),
    "the provider cache must not be used",
  );
});
