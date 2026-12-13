# Exercise demonstrations

Set `VITE_ENABLE_EXERCISE_ANIMATIONS=true` at build time. The default is off. A classified exercise can show a collapsed demonstration below its heading. New demo data has five examples at `/exercises/1` through `/exercises/5`. Older local demo records stay intact. Renaming a seeded demo clears its classification. Real exercises use the API's catalog ID, so renaming a user exercise does not change its classified movement.

## Coverage

[The mapping](../src/features/exercises/demonstrations.json) selects 13 of 52 [catalog entries](../../server/internal/exercisecatalog/catalog.json). The selection includes barbell full squat, medium-grip bench press, deadlift, standing military press, pull-up, push-up, bent-over barbell row, forearm plank, Romanian deadlift, dumbbell lateral raise, barbell curl, hammer curl and dumbbell bench press. Unknown IDs and unclassified exercises have no player. A bodyweight calf raise, for example, cannot stand in for the catalog's machine calf raise.

## Runtime and updates

The [component](../src/features/exercises/components/exercise-demonstration.tsx) imports the compact WebGL2 player and requests the selected file when opened. It cancels outstanding loads and disposes the player on close, route change or reclassification. A failed load leaves the page usable. The player handles reduced motion, visibility, touch and context recovery. Closing it explicitly releases the dedicated context when the browser supports that extension.

The player package is a generated snapshot of the standalone Exercise Animation Engine. Author, validate and review movement there. To update, run `bun run qa` in the engine, edit the reviewed ID mapping in FitTrack, then run the following from FitTrack's `client` directory. Supply the actual engine build path.

```sh
bun run animations:sync ../../exercise-anim-engine/dist
```

The importer copies player 0.4.2, its declarations and only the selected clips. It needs no registry or linked checkout at app build time. Remove obsolete clip files when dropping a mapping. The build check catches stale or unmatched files. Users can switch between front and side views, zoom or reset without a drag or pinch. Browser zoom shortcuts remain available.

Fatal WebGL errors, including failed geometry uploads, release the player and offer a retry. During context loss the panel replaces playback controls with recovery status and a Retry button. Automatic restoration retains playback speed. Retry starts a fresh player at normal speed.

## Verification

Use the project's [isolated worktree setup](../../docs/worktrees.md) and an allocated frontend port. With the flag set in the shell and `E2E_FRONTEND_MODE=preview`, run these commands from `client`.

```sh
bun run tsc
bun run lint
bun run test:pwa
bunx playwright test tests/e2e/demo/exercise-animations tests/e2e/demo/exercise-detail.test.ts --workers=1
```

The production worker precaches the 13 hashed clips (25,330 bytes total) when enabled. It keeps the existing exclusions for API and authentication requests. The offline test starts on the exercise list, waits for the installed worker, disables the network and opens a previously unvisited exercise. This verifies playback with local demo data. Signed-in exercise details still need to be available independently. No workout or account data cache was added.

The [frontend workflow](../../.github/workflows/test.yml) checks the default build first, then rebuilds with demonstrations enabled and runs the playback suite. The [authenticated workflow](../../.github/workflows/authenticated-e2e.yml) enables demonstrations with local test authentication. For local reproduction, use its isolated database and local authentication setup with the same flag, then run `bun run test:e2e:auth`. The catalog test edits synthetic records. Never point it at a production account.

The [production workflow](../../.github/workflows/fly-deploy.yml) enables the 13 mapped demonstrations for all users on the next successful deployment. Other builds keep their existing opt-in default. To disable production playback, set the GitHub Actions repository variable `VITE_ENABLE_EXERCISE_ANIMATIONS` to `false` and redeploy through the normal workflow. The new worker stops precaching clips when activated. Already open tabs can keep their old build until the update is accepted. No database migration or server rollback is required.

For phone checks use a trusted HTTPS origin or a loopback connection. Open Deadlift, expand the demonstration, rotate and pinch the view, switch to half speed, change theme, scroll outside the canvas, then close and navigate to another exercise. Test a second demo after disconnecting the test origin. Visual checks and sampled geometry do not provide professional exercise-form certification.

## Local checks on December 12, 2026

- The initial default build passed 23 guest tests. Both builds passed all three production PWA checks. The disabled build emitted clip files but precached none. The enabled precache increased by about 61 KiB including the player and clips.
- After updating the base, 428 client tests passed before review fixes. The revised player passed 14 exercise-page tests including all 13 mappings, keyboard camera changes, reduced motion, failed downloads, disabled WebGL, initialization and drawing failures, a simulated out-of-memory error, context loss and restoration, retries and offline navigation. The recovery checks also covered keyboard focus, non-throwing drawing errors and late restoration of a retired canvas. The seven focused component tests included a successful save followed by a failed refresh. The displayed movement now follows the saved classification even when that refresh fails.
- Desktop WebKit opened a previously unvisited Bench Press page and drew frames from cache while the origin rejected navigation and asset requests. The temporary test harness checked for control by the worker, 13 cached clips and WebGL draws on the Bench Press canvas. Only the test result channel stayed available. This checks loss of the origin with the browser still connected to the network.
- On a physical Pixel 9, Chrome cached 13 clips. A temporary local probe counted frames with WebGL drawing on Deadlift. Twelve 3.5-second windows averaged 59.7 updates per second across normal and half speed. This measures animation updates, not display or GPU timing. Pull-ups supported rotation, scrolling and dark mode. An unvisited Bench Press demonstration opened with the origin stopped and its port forward removed.
- On a physical iPhone, Safari rendered Deadlift at a mean of 59.6 animation updates per second across sixteen 3.5-second playback windows (58.8–59.9). The test recorded drag gestures, pause, resume and half-speed selection. Paused, input-driven redraws were excluded from playback timing. This first run used a temporary HTTP test origin over a private network with a UUID fallback for demo data. It could not test the service worker.
- A second physical iPhone run used a temporary HTTPS demo with synthetic data and no API. Safari installed the production worker, cached all 13 clips, then opened an unvisited Bench Press detail page while the origin refused pages and assets. Two probes received HTTP 503 around at least 16 distinct WebGL drawing intervals on the Bench Press canvas. Safari reported success and removed the preview worker and cache. The temporary tunnel and server were shut down. The phone stayed connected for test results. This did not test airplane mode or offline access to a signed-in account.
- In desktop Chrome, an 18-cycle open/close test deliberately retained references to the detached contexts. Before explicit release, 16 remained live and Chrome logged two warnings. The final build retained zero live contexts, logged no quota warnings and requested no clip before opening with service workers blocked. At 320 pixels and a 125% root font size the camera controls fit without horizontal overflow.
- The required authenticated suite passed all five scenarios against the Go API and a separate PostgreSQL 17 database. At 390 and 1280 pixels, a custom name retained the selected exercise, switching classification replaced the demonstration, clearing classification removed it, and restoring it survived reload. The tests compared workout history before and after. These sessions used the local authentication fixture, with no live identity provider or customer data.
