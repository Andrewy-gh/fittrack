# Environment Reference

This reference lists the variables used for local development, testing, preview deploys, and production deploys.

## Local App Runtime

Minimum server vars:

- `DATABASE_URL`: Postgres connection string for the API
- `PROJECT_ID`: Stack Auth project ID used by the backend to verify tokens

Minimum client vars:

- `VITE_PROJECT_ID`: same Stack Auth project ID, but exposed to the browser
- `VITE_PUBLISHABLE_CLIENT_KEY`: Stack Auth publishable browser key

Useful optional local vars:

- `ALLOWED_ORIGINS`: needed when the frontend is not using the default Vite proxy or same-origin `/api`
- `GEMINI_API_KEY` or `GOOGLE_API_KEY`: enables AI chat and `go run ./cmd/gemini-smoke`
- `GEMINI_MODEL`: overrides the default Gemini model
- `AI_CHAT_PRIMARY_MODEL=openai/gpt-6-luna` selects Luna for chat and workout drafts. Supply `OPENAI_API_KEY` in the server environment. Unset the model selection to return to Gemini.
- With Luna selected, set `AI_CHAT_FALLBACK=gemini` and supply the Gemini key to enable one fallback attempt on transient failures before text or tool execution. After 20 seconds without either, FitTrack switches within the existing 75-second turn deadline.
- `STRIPE_SECRET_KEY`: enables Stripe customer and checkout session creation
- `STRIPE_WEBHOOK_SECRET`: verifies Stripe webhook signatures
- `STRIPE_PREMIUM_PRICE_ID`: Stripe recurring price that grants FitTrack premium AI chat access
- `APP_BASE_URL` sets the frontend origin for Stripe redirects and the MCP issuer and resource. It defaults to `http://localhost:5173`. When enabling MCP, use the single external origin serving both the app and the MCP endpoints.
- `MCP_CLIENTS` enables [assistant connections](connected-assistants.md). Supply a JSON object of client IDs and exact redirect URLs. Production defaults to `PRODUCTION_MCP_CLIENTS` from Fly when unset. An explicit empty value disables remote access.
- `AI_CHAT_TRIAL_PROMPT_CAP`: number of AI chat prompts allowed while a Stripe subscription is `trialing`, defaults to `30`
- `VITE_API_BASE_URL`: points the client at a non-default API base URL
- `VITE_ENABLE_TRAINING_GUIDANCE`: shows the Training assessment (including muscle sets), Today's suggestion, and saved-workout suggestion panels only when set to `true`; defaults to `false`. This is a client build-time flag, so changing it requires rebuilding the frontend.

See [Stripe Billing](stripe-billing.md) for the checkout and webhook integration details.

## Worktree-local commands

See [worktree setup](worktrees.md) for the initial helper and its provisioning
limits. These variables are read from the exported process environment:

- `FRONTEND_PORT`: Vite development port (default `5173`)
- `PREVIEW_PORT`: Vite preview port (default `4173`)
- `API_PROXY_TARGET`: API origin used by both dev and preview proxies (default `http://127.0.0.1:8080`)
- `E2E_PORT`: managed Playwright frontend port (default `5173`)
- `E2E_BASE_URL`: Playwright target URL; managed local launches must match `E2E_PORT`
- `E2E_REUSE_EXISTING_SERVER=true`: explicit opt-in to an existing test target; disabled by the worktree wrapper
- `E2E_LOCAL_AUTH_API_BASE_URL`: local auth bootstrap API origin, without `/api`
- `FITTRACK_LOCAL_DATABASE_URL`: existing owning-role URL for the shared local server at `127.0.0.1:55432`; the wrapper replaces its database name
- `FITTRACK_LOCAL_RUNTIME_DATABASE_URL`: restricted `fittrack_app` URL. Setup,
  preparation, and `doctor` readiness checks require both local URLs in every
  database-backed mode, including the check inside `make test-integration`.
  Only `rls` runs connect using the restricted URL; `dev`, `test`, and `e2e`
  runs connect as the owner.

The wrapper generates mode-specific `DATABASE_URL`, API/metrics ports, frontend
origins, and proxy settings without saving credentials. It forces
`VITE_API_BASE_URL=/api` so local clients use the same-origin proxy. For direct
API access outside this wrapper, `VITE_API_BASE_URL` must include the `/api`
prefix, and `ALLOWED_ORIGINS` must allow the frontend origin.

## Local Testing

- `server/setenv.sh`: used by `make dev`, `make migrate-up`, `make migrate-down`, and `make test-short`
- `server/.env`: read by several Go integration tests, the Gemini smoke test, and Playwright setup helpers
- `client/.env`: read by the frontend and Playwright setup helpers
- `E2E_LOCAL_AUTH_ENABLED`: enables the local-only Playwright auth bootstrap on the server in `development`
- `E2E_LOCAL_AUTH_USER_ID`, `E2E_LOCAL_AUTH_EMAIL`, `E2E_LOCAL_AUTH_DISPLAY_NAME`: optional local test-user overrides for that bootstrap
- `VITE_E2E_LOCAL_AUTH_ENABLED`: lets the client trust the Playwright-seeded local auth session in dev
- `SECRET_SERVER_KEY`: optional for Playwright; lets tests create Stack Auth sessions directly instead of logging in through the UI
- `E2E_STACK_EMAIL` and `E2E_STACK_PASSWORD`: alternative to `SECRET_SERVER_KEY` for Playwright UI login with Stack credentials

Use the [authenticated E2E setup](worktrees.md#authenticated-playwright) to
configure the API and Playwright/Vite processes, including matching Stack
project IDs. The [CI workflow guide](authenticated-e2e-ci.md) describes the
isolated required suite.

## Workout reminders

The Go process reads `WEB_PUSH_PRIVATE_KEY`, a stable base64url-encoded raw P-256
private scalar without padding. Generate it once with a cryptographic key generator.
Store it as a runtime secret and keep it out of client builds and logs. The API
derives the public key. Use an HTTPS `APP_BASE_URL` for the VAPID contact. Without
the key, in-app sound still works and background delivery is disabled. Changing
keys requires renewing existing browser subscriptions. When the browser exposes
the subscription's application server key, FitTrack checks it before scheduling
and asks for a new opt-in after rotation.

Migration 48 stores one revision per account and browser installation. Scheduling
replaces the deadline and encrypted-transport subscription details. Canceling or
claiming a reminder clears the deadline and subscription while preserving the
revision to reject delayed writes. The Go dispatcher wakes on changes and at the
next deadline. It checks for missed wakeups at most every four seconds while idle.
Each process allows up to eight concurrent sends. A constrained database function
claims one due reminder at a time. Both the HTTP handlers and dispatcher use the
trusted `fittrack_app` role. Request connections set the authenticated user for
row-level security. With an empty user context the same role can claim due
subscriptions across accounts. Claims older than ten seconds are discarded.
Delivery is best effort, with a ten-second Web
Push TTL and no retries after a claim to avoid double alerts. A process crash
after claiming can lose that reminder. Roll back the application before rolling
back the migration. Removing the table discards pending alerts.

A device remembers its latest requested change and retries unconfirmed changes
when connectivity returns or the app becomes visible. If the phone remains
disconnected, a previously scheduled reminder can still arrive. Changing accounts
retires the previous browser subscription. A push already in transit can arrive
after cancellation. The notification says only “Open FitTrack” in case a previous
account signed out offline. Tapping opens the home page. Anyone holding the
device may still see when the alert arrived. Signing out requires fresh opt-in.

A visible editor requests one additional second for a pending reminder. At
expiry it chimes only after the server confirms the editor claimed that reminder
before the dispatcher. If that confirmation is lost, or the screen locks during
the handoff, the cue can be missed. With in-app sound alone the device plays
locally without a request. Graceful shutdown drains claimed sends for up to
five seconds.

On iPhone, open the installed Home Screen app and turn on **Timer alerts** in
**Today's Training**. Allow notifications and try **Preview sound**. The bell
beside the exercise clock toggles the same preference. A red bell means on,
a slashed bell means off. If notifications are unavailable, FitTrack reports
that only in-app sound is enabled.
Try a 30-second rest while visible, after switching apps and after locking. Check
pause, resume, adding or removing 15 seconds and starting early. For a carry, enter
a target in seconds and include the optional five-second lead-in before timing
the effort. The cue never finishes the set. Check delivery with Focus and Silent
mode separately. Notifications can be delayed or muted.

## Production Deploy

The production workflow, [fly-deploy.yml](../.github/workflows/fly-deploy.yml),
reads the GitHub Actions secret `DATABASE_URL` as the migration-owner
connection for Goose. That secret is **not** synced to Fly. The API instead
reads Fly's separate runtime `DATABASE_URL`, which must use the restricted
production application role, not the migration owner or a personal/admin login.
See [runtime role provisioning](../server/scripts/README.md).

The workflow also reads `VITE_PROJECT_ID` and `VITE_PUBLISHABLE_CLIENT_KEY`
for the client build and `FLY_API_TOKEN` for deployment. Set the Fly runtime
`PROJECT_ID` to the same Stack project as the client build.

Stripe settings are **runtime configuration**, not secrets consumed or synced by
this workflow. Billing still requires `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, and `STRIPE_PREMIUM_PRICE_ID` on the deployed API;
configure them separately in the Fly runtime secret store. Merely adding them
to GitHub Actions does not configure billing. Preserve existing runtime settings;
no checked-in workflow currently supplies Stripe credentials. See
[Stripe Billing](stripe-billing.md) for runtime setup and verification.

## Preview Deploys

Preview deploys use these secrets in the GitHub `review` environment, copied from
Doppler project `fittrack`, config `stg` (storage in Doppler alone does not sync them):

- `PREVIEW_MIGRATION_DATABASE_URL`: owning `postgres.<project-ref>` connection; only Goose receives it
- `PREVIEW_DATABASE_URL`: restricted `fittrack_app.<project-ref>` runtime connection
- `PREVIEW_METRICS_USERNAME`
- `PREVIEW_METRICS_PASSWORD`

Set the `review` environment variable `PREVIEW_SUPABASE_PROJECT_REF` to the
nonproduction Supabase project reference. Both database URLs must use that project,
the same shared session-pooler host on port `5432`, database `postgres`, and
`sslmode=require`. The workflow validates these before migrations. Bootstrap a new
database with migrations and `server/scripts/provision-runtime-role.sql`, then
configure the runtime login/password separately; do not use its credential for Goose.

### Preview operations

The preview workflow checks the full PR diff for risky files, including both
paths of a rename. It also accepts the `practice-deploy` label for other changes
that need a rehearsal. Pushes update the preview while either trigger applies.
Wait for `Require practice deploy` before merging. It passes when no deploy is
needed or the preview deploy and verification succeed.

Fork and Dependabot runs cannot use preview secrets. If either trigger applies,
the check fails visibly. A maintainer can run a practice deploy from a trusted
same-repository PR carrying the proposed change.

All preview apps reuse this one database. Deploying or removing an app never resets it.
Deployments are serialized across PRs, but existing apps continue serving while a
migration runs. Keep migrations compatible with those apps and coordinate schema
changes across PRs: serialization does not reconcile divergent migration histories
or isolate test data. Use isolated local databases for destructive tests.

The Fly step has a 10-minute timeout; the running job has a 20-minute limit.
If previews back up, check the **running** job's step, not the age of queued runs.
Only cancel superseded deploys that are still queued or have finished migrations.
Never interrupt Goose or cancel preview cleanup to clear the queue. If a job
times out during a migration, verify database state before retrying.

Preview machines use `FLY_REGION` (`iad` when unset or `ewr`), without changing
production's primary region. The workflow checks every machine against the PR
head/merge/run/attempt image tag and region, then requires `/ready` to report `healthy`
with database `ok`. A healthy older image alone is not evidence of deployment.

Closing the PR or clearing both preview triggers removes `fittrack-pr-<number>`
and verifies the app is gone. Cleanup succeeds when the app is already absent.
Closing an unlabeled PR still cleans up a preview created under the old workflow.
A cleanup failure fails the check. Confirm the current PR state and check Fly for
that exact app before retrying.

Fly preview apps set these runtime vars on the server:

- `DATABASE_URL`
- `PROJECT_ID`
- `ENVIRONMENT=staging`
- `RLS_ENFORCEMENT_REQUIRED=true`
- `DB_MAX_CONNS=3` and `DB_MIN_CONNS=0` to limit aggregate preview connections
- `METRICS_USERNAME`
- `METRICS_PASSWORD`

AI and Stripe credentials are not supplied by the preview workflow. Database
readiness does not verify provider login, AI access, or billing scenarios.
