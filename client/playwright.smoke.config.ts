import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// Fresh guest contexts only: no Chromium startup probe, Stack or local API.
export default defineConfig({
  ...base,
  globalSetup: undefined,
  testDir: "./tests/e2e/smoke",
  workers: process.env.CI ? 2 : undefined,
  retries: 0,
  reporter: process.env.CI ? base.reporter : "line",
  use: { ...base.use, trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      testMatch: "**/workouts.smoke.ts",
      use: devices["Desktop Chrome"],
    },
    {
      name: "firefox",
      testMatch: "**/workouts.smoke.ts",
      use: devices["Desktop Firefox"],
    },
    {
      name: "webkit",
      testMatch: "**/workouts.smoke.ts",
      use: devices["Desktop Safari"],
    },
    {
      name: "mobile-touch",
      testMatch: "**/touch.smoke.ts",
      use: { ...devices["Pixel 5"], hasTouch: true },
    },
  ],
});
