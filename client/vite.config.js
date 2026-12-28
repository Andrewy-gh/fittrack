import { defineConfig, loadEnv, normalizePath } from "vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

import { TanStackRouterVite } from "@tanstack/router-plugin/vite";
import { resolve } from "node:path";
import { resolveViteServerConfig } from "./scripts/local-server-config.ts";

// https://vitejs.dev/config/
/** @param {import("vite").ConfigEnv} env */
export default function config({ mode }) {
  const offlineDemos =
    loadEnv(mode, process.cwd(), "VITE_ENABLE_EXERCISE_ANIMATIONS")
      .VITE_ENABLE_EXERCISE_ANIMATIONS === "true";
  const staticAssets = [
    "*.{js,html,ico,png,svg}",
    ...(offlineDemos ? ["assets/*.eae"] : []),
  ];

  const globPatterns = [...staticAssets];

  // A first visit isn't controlled by the new worker. Keep guest workout and
  // exercise browsing available even before any runtime cache hits.
  const offlineModules = new Set(
    [
      "routes/index.tsx",
      "routes/_layout.tsx",
      "routes/_layout/workouts/index.tsx",
      "routes/_layout/workouts/new.tsx",
      // The editor and its three fields use React.lazy, so static imports miss them.
      "features/workouts/pages/new-workout-page.tsx",
      "components/form/date-picker.tsx",
      "components/form/notes-textarea.tsx",
      "features/workouts/components/form/workout-focus-combobox.tsx",
      "routes/_layout/workouts/$workoutId/index.tsx",
      "routes/_layout/exercises/index.tsx",
      "routes/_layout/exercises/$exerciseId.tsx",
      ...(offlineDemos ? ["vendor/eae-player/index.js"] : []),
    ].map((path) => normalizePath(resolve(import.meta.dirname, "src", path))),
  );

  return defineConfig({
    plugins: [
      TanStackRouterVite({
        autoCodeSplitting: true,
        // Keep workout queries and demo data out of the guest entry module.
        codeSplittingOptions: {
          defaultBehavior: [
            ["loader", "component"],
            ["pendingComponent"],
            ["errorComponent"],
            ["notFoundComponent"],
          ],
        },
      }),
      viteReact(),
      tailwindcss(),
      {
        name: "fittrack-offline-shell",
        generateBundle(_, bundle) {
          const shell = new Set();
          /** @param {string} file */
          function include(file) {
            const chunk = bundle[file];
            if (chunk?.type !== "chunk" || shell.has(file)) return;
            shell.add(file);
            for (const css of chunk.viteMetadata?.importedCss ?? [])
              shell.add(css);
            for (const dependency of chunk.imports) include(dependency);
          }
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== "chunk") continue;
            const source = chunk.facadeModuleId?.split("?")[0];
            if (chunk.isEntry || (source && offlineModules.has(source)))
              include(chunk.fileName);
          }
          // Workbox reads these patterns at closeBundle, after Vite hashes the files.
          globPatterns.splice(staticAssets.length, Infinity, ...shell);
        },
      },
      VitePWA({
        registerType: "prompt",
        manifestFilename: "manifest.json",
        includeAssets: [
          "favicon.svg",
          "favicon.ico",
          "logo192.png",
          "logo512.png",
          "apple-touch-icon.png",
          "apple-touch-icon-167.png",
          "apple-touch-icon-152.png",
        ],
        manifest: {
          name: "FitTrack - Track Your Workouts",
          short_name: "FitTrack",
          start_url: ".",
          scope: "/",
          display: "standalone",
          theme_color: "#f9f9f9",
          background_color: "#f9f9f9",
          icons: [
            {
              src: "favicon.svg?v=2",
              sizes: "any",
              type: "image/svg+xml",
            },
            {
              src: "apple-touch-icon.png",
              sizes: "180x180",
              type: "image/png",
            },
            {
              src: "apple-touch-icon-167.png",
              sizes: "167x167",
              type: "image/png",
            },
            {
              src: "apple-touch-icon-152.png",
              sizes: "152x152",
              type: "image/png",
            },
            {
              src: "favicon.ico?v=2",
              sizes: "64x64 32x32 24x24 16x16",
              type: "image/x-icon",
            },
            {
              src: "logo192.png",
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: "logo512.png",
              sizes: "512x512",
              type: "image/png",
            },
          ],
        },
        workbox: {
          importScripts: ["/workout-alerts-v1.js"],
          navigateFallbackDenylist: [
            /^\/handler\//,
            /^\/api\//,
            /^\/telemetry\//,
          ],
          globPatterns,
          runtimeCaching: [
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin &&
                /^\/assets\/(stack-runtime|rrweb)-[\w-]+\.js$/.test(
                  url.pathname,
                ),
              handler: "CacheFirst",
              options: {
                cacheName: "fittrack-auth-assets",
                expiration: { maxEntries: 8 },
              },
            },
            // Workbox checks precached URLs and the dedicated auth cache first.
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin &&
                /^\/assets\/[^/]+-[\w-]{8}\.(?:js|css)$/.test(url.pathname),
              handler: "CacheFirst",
              options: {
                cacheName: "fittrack-feature-assets",
                expiration: { maxEntries: 128 },
              },
            },
          ],
        },
      }),
    ],
    build: {
      // Match Tailwind CSS v4's browser floor and cover ES2023 array methods
      // (Vite 8's default includes firefox114, one release before toSorted).
      target: ["chrome111", "edge111", "firefox128", "safari16.4", "ios16.4"],
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [{ name: "rrweb", test: /rrweb/ }],
          },
        },
      },
    },
    resolve: {
      alias: {
        "@": resolve(import.meta.dirname, "./src"),
      },
    },
    ...resolveViteServerConfig(),
  });
}
