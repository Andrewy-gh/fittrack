import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import lintConfig from "../oxlint.config.ts";

const client = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(client, path), "utf8");
const knipConfig = JSON.parse(read("knip.json"));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "fittrack-guardrails-"));
  symlinkSync(
    join(client, "node_modules"),
    join(dir, "node_modules"),
    "junction",
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(dir, path, content) {
  const target = join(dir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function cli(dir, tool, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      process.execPath,
      [join(client, "node_modules", tool), ...args],
      {
        cwd: dir,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 120_000,
        env: { ...process.env, NO_COLOR: "1" },
      },
    );
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", rejectPromise);
    child.on("close", (status) => {
      resolvePromise({ status, output });
    });
  });
}

function lint(dir, path, code, extra = []) {
  put(dir, path, code);
  return cli(dir, "oxlint/bin/oxlint", [
    "--config",
    "oxlint.json",
    path,
    ...extra,
  ]);
}

describe("audit static-analysis guardrails", { concurrency: true }, () => {
  test("normal Oxlint config rejects static mutable training queries, not immutable data or text", async (t) => {
    const dir = fixture(t);
    put(dir, "package.json", '{"type":"module"}');
    const config = {
      ...lintConfig,
      jsPlugins: lintConfig.jsPlugins.map((plugin) => ({
        ...plugin,
        specifier: resolve(client, plugin.specifier),
      })),
    };
    put(dir, "oxlint.json", JSON.stringify(config));
    const path = "src/features/dashboard/weekly-summary.tsx";
    const api = '"@/client/@tanstack/react-query.gen"';
    const invalid =
      "export const options = { ...getWorkoutsQueryOptions(), staleTime: 'static' };";
    const rejected = await lint(dir, path, invalid);
    assert.equal(rejected.status, 1, rejected.output);
    assert.match(
      rejected.output,
      /training-cache\(no-static-training-data\)|training-cache\/no-static-training-data/,
    );
    // Negative control: the identical input is accepted without this rule.
    put(
      dir,
      "oxlint.json",
      JSON.stringify({
        ...config,
        overrides: config.overrides.map((override) => ({
          ...override,
          rules: {
            ...override.rules,
            "training-cache/no-static-training-data": "off",
          },
        })),
      }),
    );
    const disabled = await lint(dir, path, invalid);
    assert.equal(disabled.status, 0, disabled.output);
    put(dir, "oxlint.json", JSON.stringify(config));

    for (const code of [
      "export const options = { ...getWorkoutsQueryOptions(), staleTime: Infinity };",
      "export const options = { ...getWorkoutsQueryOptions(), staleTime: 0 };",
      "export const options = { ...getWorkoutsQueryOptions() };",
      `import { getExerciseCatalogQueryOptions } from ${api};
     export const immutable = { ...getExerciseCatalogQueryOptions(), staleTime: 'static' };`,
      `import * as catalog from ${api};
     export const immutable = { ...catalog.getExerciseCatalogQueryOptions(), staleTime: 'static' };`,
      `import { getWorkoutsQueryOptions as load } from ${api};
     export { load };
     export const catalog = (load) => ({ ...load(), staleTime: 'static' });`,
      "export const unrelated = { staleTime: 'static', label: 'static' }; // staleTime: 'static'",
      "export const options = { ...getWorkoutsQueryOptions(), meta: { staleTime: 'static' } };",
    ]) {
      const accepted = await lint(dir, path, code);
      assert.equal(accepted.status, 0, accepted.output);
    }
    for (const code of [
      `import { getWorkoutsQueryOptions as loadWorkouts } from ${api};
     export const options = { ...loadWorkouts(), staleTime: 'static' };`,
      `import { getWorkoutsQueryKey as loadWorkoutsKey } from ${api};
     export const options = { queryKey: loadWorkoutsKey(), staleTime: 'static' };`,
      `import * as workoutsApi from ${api};
     export const options = { ...workoutsApi.getWorkoutsQueryOptions(), staleTime: 'static' };`,
      `import * as workoutsApi from ${api};
     export const options = { queryKey: workoutsApi.getWorkoutsQueryKey(), staleTime: 'static' };`,
      "export const options = { ...getExerciseListQueryOptions(user), ['staleTime']: 'static' };",
      "export const options = { queryKey: ['training-assessment', user], queryFn: load, staleTime: 'static' };",
      "export const options = { queryKey: ['muscle-contributions', user], queryFn: load, staleTime: 'static' };",
      "export const options = { queryKey: getDemoExercisesQueryKey(), queryFn: load, 'staleTime': 'static' };",
    ]) {
      const result = await lint(dir, path, code);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, /Mutable training data/);
    }
    // Protect this boundary's actual literal-key shape, not just a synthetic
    // workout factory placed at the same filename.
    const recommendationPath =
      "src/features/workouts/components/form/exercise-recommendation-panel.tsx";
    const recommendation = read(recommendationPath);
    const originalRecommendation = await lint(
      dir,
      recommendationPath,
      recommendation,
    );
    assert.equal(
      originalRecommendation.status,
      0,
      originalRecommendation.output,
    );
    const staticRecommendation = recommendation.replace(
      "staleTime: 0,",
      "staleTime: 'static',",
    );
    assert.notEqual(staticRecommendation, recommendation);
    const rejectedRecommendation = await lint(
      dir,
      recommendationPath,
      staticRecommendation,
    );
    assert.equal(
      rejectedRecommendation.status,
      1,
      rejectedRecommendation.output,
    );
    assert.match(rejectedRecommendation.output, /Mutable training data/);

    for (const outside of [
      "src/client/generated.ts",
      "src/features/workouts/api/workouts.test.ts",
    ]) {
      const result = await lint(dir, outside, invalid);
      assert.equal(result.status, 0, result.output);
    }
  });

  test("normal Oxlint config rejects working out a workout's day outside the shared helper", async (t) => {
    const dir = fixture(t);
    put(dir, "package.json", '{"type":"module"}');
    const jsPlugins = lintConfig.jsPlugins.map((plugin) => ({
      ...plugin,
      specifier: resolve(client, plugin.specifier),
    }));
    put(dir, "oxlint.json", JSON.stringify({ ...lintConfig, jsPlugins }));
    const path = "src/features/dashboard/weekly-summary.tsx";
    const byKind =
      "export const day = (w) => w.dateIntent?.kind === 'calendar' ? w.dateIntent.date : null;";
    for (const code of [
      byKind,
      "export const day = (intent) => { if (intent.kind === 'calendar') { return intent.date; } return null; };",
      "export const day = (s) => s.workout_date.split('T')[0];",
      "export const day = (workout) => workout.date.slice(0, 10);",
      "export const day = (workout) => format(new Date(workout.date), 'yyyy-MM-dd');",
      "export const day = (s) => format(parseISO(s.workout_date), 'yyyy-MM-dd');",
    ]) {
      const rejected = await lint(dir, path, code);
      assert.equal(rejected.status, 1, code + rejected.output);
      assert.match(rejected.output, /Call workoutDay\(date, dateIntent\)/);
    }
    for (const code of [
      "export const day = (w) => workoutDay(w.date, w.dateIntent);",
      "export const timeless = (w) => w.dateIntent?.kind === 'calendar';",
      "export const label = (w) => w.dateIntent?.kind === 'calendar' ? w.focus : time(w.date);",
      "export const today = () => format(new Date(), 'yyyy-MM-dd');",
      "export const start = (period) => period.date.slice(0, 10);",
    ]) {
      const accepted = await lint(dir, path, code);
      assert.equal(accepted.status, 0, code + accepted.output);
    }
    for (const allowed of [
      "src/features/workouts/utils/workout-day.ts",
      "src/features/dashboard/weekly-summary.test.tsx",
    ]) {
      const accepted = await lint(dir, allowed, byKind);
      assert.equal(accepted.status, 0, accepted.output);
    }
  });

  test("Vite-only typecheck rejects an inert Vitest test block in the actual config", async (t) => {
    const dir = fixture(t);
    put(dir, "package.json", '{"type":"module"}');
    put(dir, "tsconfig.vite.json", read("tsconfig.vite.json"));
    put(
      dir,
      "scripts/local-server-config.ts",
      read("scripts/local-server-config.ts"),
    );
    const original = read("vite.config.js");
    put(dir, "vite.config.js", original);
    const valid = await cli(dir, "typescript/bin/tsc", [
      "-p",
      "tsconfig.vite.json",
    ]);
    assert.equal(valid.status, 0, valid.output);
    put(
      dir,
      "vite.config.js",
      original.replace(
        "defineConfig({",
        "defineConfig({ test: { setupFiles: ['./never-loaded.ts'] },",
      ),
    );
    const invalid = await cli(dir, "typescript/bin/tsc", [
      "-p",
      "tsconfig.vite.json",
    ]);
    assert.equal(invalid.status, 2, invalid.output);
    assert.match(invalid.output, /'test' does not exist in type/);
    // Before this guard the JS config was not checked at all.
    const unchecked = await cli(dir, "typescript/bin/tsc", [
      "-p",
      "tsconfig.vite.json",
      "--checkJs",
      "false",
    ]);
    assert.equal(unchecked.status, 0, unchecked.output);
  });

  test("Knip follows active setup and exposes orphan tooling, setup files and dependencies", async (t) => {
    const dir = fixture(t);
    const pkg = {
      type: "module",
      scripts: { test: "vitest run" },
      devDependencies: { vitest: "5.0.1" },
    };
    put(dir, "package.json", JSON.stringify(pkg));
    put(dir, "knip.json", JSON.stringify(knipConfig));
    put(
      dir,
      "vitest.config.ts",
      "export default { test: { setupFiles: ['./tests/setup.ts'] } };",
    );
    put(dir, "tests/setup.ts", "console.log('active setup');");
    put(
      dir,
      "tests/example.test.ts",
      "import { test } from 'vitest'; test('example', () => {});",
    );
    const run = (args = []) =>
      cli(dir, "knip/bin/knip.js", ["--config", "knip.json", ...args]);
    const valid = await run();
    assert.equal(valid.status, 0, valid.output);
    const orphans = [
      "src/test/setup.ts",
      "scripts/retired-config.ts",
      "tools/retired-tool.ts",
    ];
    for (const path of orphans) put(dir, path, "console.log('orphan');");
    const invalid = await run();
    assert.equal(invalid.status, 1, invalid.output);
    for (const path of orphans)
      assert.ok(invalid.output.includes(path), invalid.output);
    for (const path of orphans) rmSync(join(dir, path));
    put(dir, "src/dead.ts", "console.log('dead production file');");
    const production = await run(["--production"]);
    assert.equal(production.status, 1, production.output);
    assert.match(production.output, /src\/dead.ts/);
    rmSync(join(dir, "src/dead.ts"));
    put(
      dir,
      "package.json",
      JSON.stringify({ ...pkg, dependencies: { valibot: "1.5.0" } }),
    );
    for (const args of [[], ["--production"]]) {
      const unused = await run(args);
      assert.equal(unused.status, 1, unused.output);
      assert.match(unused.output, /Unused dependencies/);
      assert.match(unused.output, /valibot/);
    }
    put(dir, "package.json", JSON.stringify(pkg));
    const restored = await run(["--production"]);
    assert.equal(restored.status, 0, restored.output);
    put(
      dir,
      "package.json",
      JSON.stringify({
        ...pkg,
        devDependencies: { ...pkg.devDependencies, valibot: "1.5.0" },
      }),
    );
    const unusedDev = await run();
    assert.equal(unusedDev.status, 1, unusedDev.output);
    assert.match(unusedDev.output, /Unused devDependencies/);
    assert.match(unusedDev.output, /valibot/);
    put(
      dir,
      "package.json",
      JSON.stringify({
        ...pkg,
        scripts: { ...pkg.scripts, retired: "fittrack-missing-tool" },
      }),
    );
    put(
      dir,
      "vitest.config.ts",
      "export default { test: { setupFiles: ['./tests/setup.ts', './tests/missing-setup.ts'] } };",
    );
    const brokenConfig = await run();
    assert.equal(brokenConfig.status, 1, brokenConfig.output);
    assert.match(brokenConfig.output, /Unresolved imports/);
    assert.match(brokenConfig.output, /missing-setup/);
    assert.match(brokenConfig.output, /Unlisted binaries/);
    assert.match(brokenConfig.output, /fittrack-missing-tool/);
    // The previous include list silently omitted missing config imports and binaries.
    put(
      dir,
      "knip-old.json",
      JSON.stringify({
        ...knipConfig,
        include: knipConfig.include.filter(
          (issue) => issue !== "unresolved" && issue !== "binaries",
        ),
      }),
    );
    const old = await cli(dir, "knip/bin/knip.js", [
      "--config",
      "knip-old.json",
    ]);
    assert.equal(old.status, 0, old.output);
  });
});
