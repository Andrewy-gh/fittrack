# FitTrack Client

React frontend for FitTrack, built with Vite, TypeScript, TanStack Router, and TailwindCSS v4.

## Getting Started

```bash
cp .env.example .env
# set VITE_PROJECT_ID and VITE_PUBLISHABLE_CLIENT_KEY first
bun install
bun run prepare  # optional: enable local Husky git hooks
bun run dev       # http://localhost:5173 (proxies API calls to :8080)
# or
bun run start     # http://localhost:3000 unless FRONTEND_PORT is set
```

`bunfig.toml` skips install scripts and delays newly published package versions by default. Husky is still installed through dev dependencies; run `bun run prepare` when you want local git hooks enabled.

## Available Commands

```bash
bun run dev           # Development server (FRONTEND_PORT, default 5173)
bun run start         # Development server (FRONTEND_PORT, default 3000)
bun run build         # Production build
bun run serve         # Preview production build (PREVIEW_PORT, default 4173)
bun run serve:test    # Preview on E2E_PORT (default 5173)
bun run api:generate  # Generate Swagger, then the TypeScript API client
bun run api:check     # Verify all generated API files are fresh (no writes)
bun run fmt           # Format client files with oxfmt
bun run fmt:check     # Check client formatting with oxfmt
bun run test          # Run unit tests (Vitest)
bun run test:e2e      # Run end-to-end tests (Playwright)
bun run test:e2e:smoke # Guest browser, ARIA and touch checks (setup below)
bun run test:e2e:ci   # Build then run E2E tests (CI mode)
bun run lint          # Lint with oxlint
bun run knip          # Check for unused files and dependency drift
bun run knip:production # Check for code unused by the production app
bun run tsc           # Type-check client and Vite-only configuration
bun run test:guardrails # Exercise audit lint/config/Knip CLI regression fixtures
```

See [audit static-analysis guardrails](docs/audit-static-guardrails.md) for rule scope, diagnostics and exclusions.

## Authentication

This project uses [Stack Auth](https://stack-auth.com/) for authentication. Configure the following in `.env`:

```env
VITE_PROJECT_ID=<your-stack-project-id>
VITE_PUBLISHABLE_CLIENT_KEY=<your-stack-publishable-key>
```

Optional:

```env
VITE_API_BASE_URL=http://localhost:8080/api
```

You usually do not need `VITE_API_BASE_URL` during local dev because Vite proxies `/api` to the backend by default.

### Local ports and worktrees

Export `FRONTEND_PORT` (default `5173`), `PREVIEW_PORT` (default `4173`),
`E2E_PORT` (default `5173`), and `API_PROXY_TARGET` (default
`http://127.0.0.1:8080`) in the command environment. These settings are not
browser-visible `VITE_` variables, and Vite's `.env` files are not loaded by the
server configuration. The repo's worktree helper supplies them automatically;
see [the worktree setup guide](../docs/worktrees.md).

`bun run start` keeps its legacy default port `3000`, but honors an exported
`FRONTEND_PORT` just like `bun run dev`.

```bash
FRONTEND_PORT=24000 API_PROXY_TARGET=http://127.0.0.1:24001 bun run dev
PREVIEW_PORT=24006 API_PROXY_TARGET=http://127.0.0.1:24001 bun run serve
E2E_PORT=24003 API_PROXY_TARGET=http://127.0.0.1:24004 bun run test:e2e
```

Development and preview servers bind to `127.0.0.1` by default and fail when their requested port is occupied;
they never silently move to the next port. Playwright launches its server on
`E2E_PORT`, even when the development and preview port settings differ, and
refuses to reuse an existing server by default. Use
`E2E_REUSE_EXISTING_SERVER=true` only when you deliberately want that server.

An explicit `E2E_BASE_URL` must use HTTP `localhost` or `127.0.0.1` on
`E2E_PORT` for a managed server. A different origin requires
`E2E_REUSE_EXISTING_SERVER=true`; Playwright then tests that existing target
without launching a local server. Local auth bootstrap also uses
`API_PROXY_TARGET` unless `E2E_LOCAL_AUTH_API_BASE_URL` is set explicitly.

For authenticated E2E, follow the [API and Playwright setup](../docs/worktrees.md#authenticated-playwright). Setting only the frontend flag does not enable local auth.

## API Client Generation

After changing backend API structs or annotations, run the complete workflow
from `client/` (Go, Node, and Bun must be on PATH):

```bash
bun install --frozen-lockfile
bun run api:generate
bun run api:check
bun run tsc
```

`api:generate` first runs pinned Swag v1.16.6 to generate Swagger JSON/YAML from
Go, then the installed `@hey-api/openapi-ts` generator with
`openapi-ts.config.ts`, followed by formatting/lint fixes. Review and explicitly
stage `server/docs/swagger.json`, `server/docs/swagger.yaml`, and
`client/src/client/` with the API change. `server/docs/docs.go` is a custom
embedding wrapper, not generated output. `bun run openapi-ts` alone only reads
the existing spec and can miss backend changes.

For managed worktree commands, generator configuration, hook staging safeguards,
and CI freshness checks, see [API type generation](docs/api-type-generation.md).

## Adding shadcn Components

```bash
bunx shadcn@latest add button
```

## Routing

File-based routing via TanStack Router. Routes live in `src/routes/`. The router Vite plugin auto-generates the route tree on file changes.

## Testing

- **Unit tests**: Vitest - `bun run test`. DOM-free tests listed in `vitest.config.ts` share a Node worker; the rest use jsdom
- **E2E tests**: Playwright (Chrome) - `bun run test:e2e`
- **Project hygiene**: oxlint and knip - `bun run lint` and `bun run knip`
- E2E tests live in `tests/e2e/`

### Profile Vitest imports

Use the locked client dependencies and the [unit worktree setup](../docs/worktrees.md#shared-runtime-profiles-and-readiness).
From the repository root with the pinned tools on PATH, run the following in PowerShell.

```powershell
Set-Location client
bun install --frozen-lockfile
node ../scripts/worktree.ts prepare --mode unit --json
```

After preparation reports ready, save this temporary reporter as `client/profile.mjs`. From `client/`, create the ignored `../.worktree/` directory if needed.

```js
import { appendFileSync } from "node:fs";
export default class Profile {
  onTestModuleEnd(m) {
    appendFileSync(
      "../.worktree/profile.jsonl",
      JSON.stringify({ file: m.relativeModuleId, stats: m.diagnostic() }) +
        "\n",
    );
  }
}
```

From `client/`, start with no existing profile output. Keep the checkout, worker count, and cache conditions consistent. Compare repeated passing runs; a failed run or a noisy host can skew phase totals. Move each output before repeating because the reporter appends.

```powershell
foreach ($i in 1,2,3) {
  node ../scripts/worktree.ts run unit -- node node_modules/vitest/vitest.mjs run --maxWorkers=1 --experimental.importDurations.limit=500 --reporter=default --reporter=./profile.mjs
  $code = $LASTEXITCODE
  Rename-Item ../.worktree/profile.jsonl "p$i.jsonl" -ErrorAction Stop
  if ($code) { Write-Warning "Run $i failed. Inspect separately." }
}
```

Read elapsed time and pass counts from the default reporter. Collection time includes
suite callbacks and transform waits; it is not all import cost. Check whether the
500-entry cap was reached before treating the import ranks as complete. To rank individual
imports, save this as `client/summarize.py` and run
`python summarize.py ../.worktree/p2.jsonl ../.worktree/p3.jsonl` (choose the files
from passing runs). The script sums phase durations and module self times in
seconds; do not add import self times to the phase totals.
Remove the two temporary scripts after profiling. Keep the raw logs local.

```python
import collections, json, sys

for path in sys.argv[1:]:
    with open(path, encoding="utf-8") as stream:
        rows = [json.loads(line)["stats"] for line in stream]
    print(path, len(rows), "files")
    for field in ("collectDuration", "setupDuration", "environmentSetupDuration"):
        print(field, round(sum(row[field] for row in rows) / 1000, 2))
    times, callers = collections.Counter(), collections.defaultdict(collections.Counter)
    print("max entries", max(len(row["importDurations"]) for row in rows))
    for row in rows:
        for name, entry in row["importDurations"].items():
            times[name] += entry["selfTime"]
            callers[name][entry.get("importer")] += 1
    for name, ms in times.most_common(12):
        print(round(ms / 1000, 2), sum(callers[name].values()), name, callers[name].most_common(3))
```

For Bun parity work, use the [pinned Windows/Vite 8 Vitest baseline](https://github.com/Andrewy-gh/fittrack/blob/d7b0efc44e7e6c5a340976322f7141cfdfdb16fa/docs/vitest-import-overhead.md).
It records the code revision (`ca5b960e`), tool versions, the two passing
one-worker full-suite runs, and the controlled formatter trial. Those timings
are historical comparisons, not current performance targets.

### Guest browser, accessibility and touch smoke

From `client/`, use the locked Playwright version. No backend, Stack credentials,
stored login or database is needed. In a linked checkout, [allocate and check
ports](../docs/worktrees.md) first (`node ../scripts/worktree.ts init`, then
`check` and `status`). Export that checkout's `E2E_PORT` (`e2eFrontend`) and
`API_PROXY_TARGET` (`http://127.0.0.1:<e2eApi>`); leave `E2E_BASE_URL` and
`E2E_REUSE_EXISTING_SERVER` unset. Don't run another suite on the same port.

```bash
bun install --frozen-lockfile
bunx playwright install chromium firefox webkit # add --with-deps on Linux
bun run test:e2e:smoke
```

For CI parity, build first (`bun run build`) and set `E2E_FRONTEND_MODE=preview`
for the test command. Playwright starts and stops Vite. To diagnose a failure,
append `--project=webkit`, `--project=firefox`, `--project=chromium` or
`--project=mobile-touch`. The frontend CI job runs the suite against the production
build and uploads `playwright-report-smoke` and `test-results-smoke` in the
Playwright artifact. Open a failed test's trace with `bunx playwright show-trace PATH_TO_TRACE_ZIP`.

- **Desktop Chromium, Firefox and WebKit:** navigate from Workouts to the Notes
  dialog by keyboard. Tab must reach New Workout and Notes. Windows WebKit
  skips native links, so there the test checks New Workout's tab index and
  starts focus on that link before using Enter and tabbing to Notes.
  Partial ARIA snapshots check landmark hierarchy and named controls.
  The test checks focus, a dynamic validation alert, the textbox's
  accessible error description and recovery on correction and Escape. These are
  screen-reader-facing semantics, **not** actual speech, timing, virtual cursor
  behavior or VoiceOver/NVDA/TalkBack integration.
- **Mobile Chromium:** Pixel 5 emulation uses touch taps for workout focus and
  Chromium's touch input protocol for drawer dismissal and press-hold reorder
  through save and reload. This exercises browser gesture handling, not physical
  touch hardware. Desktop WebKit is not shipping Safari or iOS.

`playwright.smoke.config.ts` selects `tests/e2e/smoke/*.smoke.ts` separately so
neither the ordinary Chromium run nor required authenticated E2E expands to all
engines. Do not use this guest check as evidence of authenticated coverage.

#### Optional Android emulator check (outside CI)

Use a dedicated, unlocked Android Studio Google Play AVD with Chrome's first-run
prompts completed, Android SDK Platform Tools on PATH and no signed-in FitTrack
session. Build as above, then run `bun run serve:test` on your assigned `E2E_PORT`.
In another Bash terminal with the same port, use the serial from `adb devices`:

```bash
serial=emulator-5554 # replace with the dedicated AVD's serial
adb -s "$serial" reverse --no-rebind tcp:$E2E_PORT tcp:$E2E_PORT
adb -s "$serial" shell am start -a android.intent.action.VIEW \
  -d "http://127.0.0.1:$E2E_PORT/workouts" com.android.chrome
adb -s "$serial" exec-out screencap -p > ../.worktree/android-workouts.png
```

Use current screenshot coordinates (device pixels) with `adb -s "$serial" shell
input tap X Y`. Open the navigation menu, then `input swipe X Y 5 Y 300` from
inside it; expect Workouts to remain visible and the drawer to close. Open a
Lower Body workout → Edit → Edit order. Use `input draganddrop X1 Y1 X2 Y2 500`
from the squat handle to the deadlift handle; save the order, save the workout
and reload to verify Deadlift comes first. Capture before/after screenshots and
record the AVD and Chrome versions. Remove only the mapping you created with
`adb -s "$serial" reverse --remove tcp:$E2E_PORT` and stop Vite. This checks
Android Chrome, not an installed standalone PWA, iOS Safari, OS assistive
technology or a physical device; report those separately as unverified.

### Local Structured Chat E2E

Configure [both processes for local auth](../docs/worktrees.md#authenticated-playwright)
so Playwright can create a deterministic test session without a provider login.
With the worktree's E2E API running, run the structured chat reopen/import test
from `client/`:

```bash
node ../scripts/worktree.ts run e2e -- bun run test:e2e -- tests/e2e/auth/structured-workout-chat-import.test.ts
```

## PWA

`vite.config.js` owns the app manifest. The production build generates and links
`/manifest.json`, preserving the existing install URL, app identity and icon
variants. Keep manual favicon and Apple touch-icon links in `index.html`.
Run `bun run test:pwa` to build and check the delivered manifest, icon assets,
and service worker.

The production build uses `vite-plugin-pwa` with prompt-based service-worker
updates. Workbox precaches matching built JS, CSS, HTML, ICO, PNG, and SVG files,
plus the configured icon assets. Cached app-shell assets can be available offline;
this does not make authenticated API-backed features work offline.

In `vite.config.js`, navigation fallback excludes `/api/` and `/handler/`.
The service worker does not runtime-cache API responses or queue offline
mutations. Existing `api-cache` entries from older builds are not migrated or
purged by this change.
