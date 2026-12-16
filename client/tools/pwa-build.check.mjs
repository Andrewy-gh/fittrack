import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFile, readdir } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { loadEnv } from "vite";

const buildDirectory = resolve(process.env.FITTRACK_PWA_BUILD_DIR || "dist");
const origin = "https://fittrack.example";

test("the exercise catalog maps only to shipped clips and each built clip is precached", async () => {
  const catalog = JSON.parse(
    await readFile("../server/internal/exercisecatalog/catalog.json", "utf8"),
  );
  const directory = "src/features/exercises";
  const mapping = JSON.parse(
    await readFile(directory + "/demonstrations.json", "utf8"),
  );
  for (const id of Object.keys(mapping))
    assert.ok(
      catalog.some((entry) => entry.id === id),
      "Unknown exercise " + id,
    );
  const expected = Object.values(mapping)
    .map((id) => id + ".eae")
    .sort();
  assert.deepEqual((await readdir(directory + "/clips")).sort(), expected);
  const assets = resolve(buildDirectory, "assets");
  const built = (await readdir(assets)).filter((name) => name.endsWith(".eae"));
  const enabled =
    loadEnv("production", process.cwd(), "VITE_ENABLE_EXERCISE_ANIMATIONS")
      .VITE_ENABLE_EXERCISE_ANIMATIONS === "true";
  if (!enabled && !built.length) return;
  assert.equal(built.length, expected.length);
  const worker = await readFile(resolve(buildDirectory, "sw.js"), "utf8");
  for (const name of expected) {
    const source = await readFile(resolve(directory, "clips", name));
    const file = built.find((file) => file.startsWith(name.slice(0, -4) + "-"));
    assert.ok(file, "Missing clip " + name);
    assert.deepEqual(await readFile(resolve(assets, file)), source);
    assert.equal(
      worker.includes("assets/" + file),
      enabled,
      "Unexpected precache policy for " + file,
    );
  }
});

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

test("production worker always displays a private timer notification", async () => {
  const worker = await readFile(resolve(buildDirectory, "sw.js"), "utf8");
  assert.ok(worker.includes("/workout-alerts-v1.js"));
  const events = new Map();
  const displayed = [];
  const opened = [];

  const self = {
    addEventListener: (name, callback) => events.set(name, callback),
    clients: {
      matchAll: async () => [],
      openWindow: async (target) => opened.push(target),
    },
    registration: {
      showNotification: async (title, options) =>
        displayed.push([title, options.body, options.tag]),
    },
  };
  runInNewContext(
    await readFile(resolve(buildDirectory, "workout-alerts-v1.js"), "utf8"),
    { self, URL },
  );
  for (const kind of ["rest", "carry"]) {
    events.get("push")({
      data: { json: () => ({ kind, exercise: "private" }) },
      waitUntil: () => {},
    });
  }
  let clicked;
  events.get("notificationclick")({
    notification: { tag: "workout-timer", close() {} },
    waitUntil: (value) => {
      clicked = value;
    },
  });
  await clicked;
  assert.deepEqual(opened, ["/"]);
  assert.deepEqual(displayed, [
    ["FitTrack", "Open FitTrack", "workout-timer"],
    ["FitTrack", "Open FitTrack", "workout-timer"],
  ]);
});

test("the guest install defers Stripe until auth is requested", async () => {
  const assets = resolve(buildDirectory, "assets");
  const worker = await readFile(resolve(buildDirectory, "sw.js"), "utf8");
  const html = await readFile(resolve(buildDirectory, "index.html"), "utf8");
  const scripts = (await readdir(assets)).filter((name) =>
    name.endsWith(".js"),
  );
  const stripe = [];
  for (const name of scripts) {
    if (
      (await readFile(resolve(assets, name), "utf8")).includes("js.stripe.com")
    ) {
      stripe.push(name);
      assert.ok(!html.includes(name), "HTML eagerly loads " + name);
      assert.ok(!worker.includes(name), "Worker precaches " + name);
    }
  }
  assert.ok(stripe.length > 0, "expected a bundled Stripe loader");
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
