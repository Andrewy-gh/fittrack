import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// Pure logic tests: no DOM and no vi.mock. They share one Node worker instead of
// paying for a fresh worker and jsdom per file. New tests default to "dom"; list
// a file here only if it leaves no module state, stubs or timers behind.
const nodeTests = [
  "src/components/charts/historical-range-timeline.test.ts",
  "src/components/nav/use-active-path.test.ts",
  "src/features/analytics/api/documented-api-contract.test.ts",
  "src/features/analytics/utils/analytics-workouts.test.ts",
  "src/features/chat/api/billing.test.ts",
  "src/features/chat/api/feature-access.test.ts",
  "src/features/chat/utils/ai-workout-draft.test.ts",
  "src/features/chat/utils/chat-draft-store.test.ts",
  "src/features/chat/utils/chat-operation-controller.test.ts",
  "src/features/exercises/utils/metrics-history.test.ts",
  "src/features/exercises/utils/session-metric-buckets.test.ts",
  "src/features/workouts/api/workout-form-values.test.ts",
  "src/features/workouts/api/workout-query-options.test.ts",
  "src/features/workouts/utils/workout-insights.test.ts",
  "src/features/workouts/utils/workouts-filters.test.ts",
  "src/lib/local-storage.test.ts",
  "src/lib/pagination-utils.test.ts",
  "src/lib/route-search-validation.test.ts",
  "src/lib/utils.test.ts",
  "src/test/routes/exercises/exercise-historical-1rm.test.ts",
  "src/test/routes/search-validation.test.ts",
];

export default defineConfig({
  // Ordinary unit tests must not load provider credentials from Vite env files.
  envDir: false,
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    // Runtime defaults also override inherited public settings; vi.stubEnv can
    // still supply explicit synthetic configuration in provider-config tests.
    env: {
      VITE_PROJECT_ID: "",
      VITE_PUBLISHABLE_CLIENT_KEY: "",
    },
    // Exclude e2e tests (they use Playwright, not Vitest)
    exclude: ["**/node_modules/**", "**/tests/e2e/**"],
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: nodeTests,
          isolate: false,
          setupFiles: ["./tests/setup.node.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          exclude: nodeTests,
          setupFiles: ["./tests/setup.ts"],
        },
      },
    ],
  },
});
