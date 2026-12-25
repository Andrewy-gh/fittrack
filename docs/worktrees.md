# Concurrent linked worktrees

**Creating a Git worktree is not setup.** In each worktree use
`node scripts/worktree.ts prepare --mode dev`, then `run` below.
The individual `init` and `db setup` commands remain available.
The separately installed **worktree-runtime Go CLI** owns allocation, locks,
process supervision, status and recovery. One per-user registry coordinates
linked worktrees and independent clones. This repo keeps only
`worktree-runtime.json`, its FitTrack environment adapter and database setup.
Never copy `.worktree/` or source another checkout's database environment.

Ordinary single-checkout development does not require this CLI. Concurrent
agent work needs it or equivalent isolation. Process Compose is optional and
is not a FitTrack dependency.

## Shared runtime profiles and readiness

Profile resolution, diagnostic output and preparation orchestration now belong
in the native **worktree-runtime repository**, not a FitTrack TypeScript loader.
Build/install that updated runtime first; an older binary does not understand
this manifest's `profile`, `doctor` and `prepare` fields. Select it on PATH or
set `WORKTREE_RUNTIME` to its absolute native executable. A machine profile
cannot bootstrap discovery of the executable that reads it.

The native CLI and FitTrack bridge both support:

```bash
worktree-runtime doctor --mode e2e --json
worktree-runtime prepare --mode e2e --json
# Equivalent FitTrack syntax, including the optional pinned-major assertion:
node scripts/worktree.ts doctor --mode e2e --json
node scripts/worktree.ts prepare --mode e2e --major 17 --json
```

Configure a machine once with a profile outside every checkout. The default is
`%LOCALAPPDATA%/fittrack/worktree-profile.json` on Windows, or
`$XDG_CONFIG_HOME/fittrack/worktree-profile.json` on Unix (default `~/.config`).
Create the parent directory/file. Profiles contain tool settings and credential
references only, never actual credential values:

```json
{
  "version": 1,
  "environment": {
    "FITTRACK_GOOSE": "C:/path/to/goose.exe",
    "FITTRACK_LOCAL_POSTGRES_CONTAINER": "fittrack-postgres17"
  },
  "credentials": {
    "provider": "doppler",
    "project": "fittrack",
    "config": "dev_local"
  }
}
```

`dev_local` is an example, not an automatically created config. Authenticate
Doppler in the actual agent environment and choose an existing development
config containing both **local** URLs described below. A generic `DATABASE_URL`
is never their fallback; remote URLs remain refused. Only `dev`, `dev_*` and
`dev-*` configurations are accepted. Omit `credentials` when using a session or
existing ignored env files. Omit the container setting for native PostgreSQL.
Older profiles may retain `WORKTREE_RUNTIME` metadata, but it cannot locate the
CLI: managed adapters receive the actual running executable's path from native
runtime ownership, with `runtime` provenance.

Choose a profile with `--profile <absolute-path>` before the command's `--`,
`WORKTREE_PROFILE`, or the FitTrack alias `FITTRACK_WORKTREE_PROFILE`, in that
order. Missing defaults are optional; explicit invalid selection fails closed
for run/setup/doctor/prepare. Inspection/allocation/cancellation need no profile,
so a deleted profile cannot prevent `stop` from cancelling an owned run.

The manifest declares allowlists and env files. Explicit session values (even
empty) win, then `server/.env.local`, `client/.env.local`, `server/.env`,
`client/.env`, then profile/Doppler. Native resolution imports only allowlisted
values in memory, never dumps credentials, mutates global env, or writes them
to allocation/registry/reports. Reports expose source labels only. It does not
create credentials, log in, reset passwords or start/replace services.

`doctor` checks the allocation and calls FitTrack's read-only adapter for tools,
mode-specific dependencies, local service/credentials/version, database ownership,
migrations and relevant auth/browser configuration. It creates no allocation,
roles or databases. `prepare` runs bootstrap checks, native init, the declared
existing database setup under native admission/containment, then doctor again.
It stops on failure without retries or rollback. FitTrack's existing setup owns
role/password/data preservation and refuses adoption of unowned databases.

Modes: `dev`, `test` (Go/integration), `rls`, `e2e`, `unit`. Preparation
provisions four isolated database targets. Both local targets use PostgreSQL 17.12;
the bridge's optional `--major` assertion must match the selected target.

### Separate Supabase PostgreSQL 17.12 worktree on Windows

The optional `.worktree/postgres-target` file with exact text `supabase-17.12`
selects the pinned Supabase image on `127.0.0.1:26432`. Leave it absent for
the standard shared PostgreSQL 17.12 setup. This opt-in requires the exact Supabase image digest
`sha256:8630950b489ecc70563300180287a98c192a4a48f5ae00b4febdaeea1abe85de`,
a running container labeled `fittrack.local-postgres=17.12` and
`fittrack.worktree=<native worktree ID>`, and a single loopback Docker port
mapping `127.0.0.1:26432:5432`. The Go checker verifies the running container,
address and exact server patch version before database setup. Do not use this
opt-in to adopt or migrate existing PG15 data. CI stays on its own pin.

For a fresh, clean worktree, launch Docker Desktop's Linux engine and run
these commands from that worktree's root in PowerShell 7:

```powershell
$env:WORKTREE_RUNTIME = "$HOME\go\bin\worktree-runtime.exe"
$env:GOTOOLCHAIN = 'go1.26.12'
$oldGobin = $env:GOBIN
try {
  $env:GOBIN = Join-Path $PWD.Path '.worktree\bin'
  go install -p=1 -tags='no_mysql,no_sqlite3,no_mssql,no_ydb,no_vertica,no_clickhouse,no_turso' github.com/pressly/goose/v3/cmd/goose@v3.24.3
  if ($LASTEXITCODE -ne 0) { throw 'Goose installation failed' }
} finally {
  $env:GOBIN = $oldGobin
}
docker --host npipe:////./pipe/docker_engine pull supabase/postgres@sha256:8630950b489ecc70563300180287a98c192a4a48f5ae00b4febdaeea1abe85de
./scripts/bootstrap-local-pg17.ps1 -Runtime $env:WORKTREE_RUNTIME
$env:WORKTREE_PROFILE = (Resolve-Path .worktree/pg17-profile.json).Path
node scripts/worktree.ts prepare --mode test --major 17 --json
```

Bootstrap refuses existing containers, volumes, or environment files. It never
removes data and should not be rerun for an already provisioned checkout. Do
not export other checkouts' database or provider credentials in this shell.
The last command creates/migrates the four owned databases. For the frontend
and API, install locked client dependencies (`cd client; bun install --frozen-lockfile`)
and add `PROJECT_ID` and `E2E_LOCAL_AUTH_ENABLED=true` to `server/.env.local`.
Create `client/.env.local` with the matching `VITE_PROJECT_ID`,
`VITE_PUBLISHABLE_CLIENT_KEY`, and `VITE_E2E_LOCAL_AUTH_ENABLED=true`. Use only
public Stack SDK configuration from the documented authenticated E2E workflow;
do not copy any secret keys or account credentials.

For a provisioned PG17 worktree, run from its root in PowerShell:

```powershell
$env:WORKTREE_RUNTIME = "$HOME\go\bin\worktree-runtime.exe"
$env:WORKTREE_PROFILE = (Resolve-Path .worktree/pg17-profile.json).Path
$env:GOTOOLCHAIN = 'go1.26.12'
# Only when the dedicated container is stopped:
docker --host npipe:////./pipe/docker_engine start ((Get-Content $env:WORKTREE_PROFILE -Raw | ConvertFrom-Json).environment.FITTRACK_LOCAL_POSTGRES_CONTAINER)
node scripts/worktree.ts doctor --mode dev --major 17 --json
```

The ignored profile selects the dedicated container and pinned Goose executable without invoking Doppler. The worktree's
ignored `server/.env.local` contains freshly generated local-only login URLs;
do not copy them to another checkout. Use two terminals with the same environment
above, then run from the worktree root:

```powershell
# Terminal 1
Push-Location server
node ../scripts/worktree.ts run dev -- go run ./cmd/api
# Terminal 2
Push-Location client
node ../scripts/worktree.ts run dev -- bun run dev
```

Use the frontend URL shown by Vite. With the PG17 opt-in, the managed
development API, metrics and Vite only listen on loopback. The prepared example uses the documented
public Stack SDK configuration and local synthetic authentication, not a
production login. For a manual authenticated browser session, open the local
frontend, then run the following in that tab's developer console. The two
ports come from the worktree's allocation: use the frontend and API ports from
`node scripts/worktree.ts status`. Replace `API_PORT` below.
The bootstrap call is restricted to development and creates only the local
synthetic user.

```js
const r = await fetch("http://127.0.0.1:API_PORT/dev/e2e/auth/bootstrap", { method: "POST" });
if (!r.ok) throw new Error(`Local bootstrap failed: ${r.status}`);
const u = await r.json();
localStorage.setItem("fittrack-local-e2e-auth", JSON.stringify({
  userId: u.user_id, email: u.email, displayName: u.display_name
}));
location.reload();
```

From the worktree root, `node scripts/worktree.ts stop dev`
stops the app. To keep the isolated DB data without leaving it running, use
`docker stop <dedicated-container>`; its named data volume is preserved.

Unit preparation skips database setup and credential-provider retrieval:

```bash
node scripts/worktree.ts prepare --mode unit --json
# From client/:
node ../scripts/worktree.ts run unit -- bun run test -- --maxWorkers=1
```

Unit commands still use native allocation/containment, strip DB/Stripe credentials,
and use the client's absolute test API base (`http://localhost/api`) for Node
Request tests. This includes the `/api` prefix; no API or proxy is started.
The documented command bounds Vitest to one worker for memory-limited hosts.
Direct Bun unit launches also receive `--no-env-file` so Bun cannot automatically restore stripped values
when executing a file or eval; non-unit Bun loading remains unchanged.
Vitest independently disables Vite env-file loading and clears inherited public
Stack settings for ordinary units. Provider-config tests can use explicit
synthetic values via `vi.stubEnv`. Before application imports, unit setup guards
global fetch and Node TCP connection creation (including HTTP/HTTPS and Node's
fetch/undici). Unexpected transport is recorded and fails hooks even if the
caller catches its rejection. Diagnostics omit request URLs and credentials.
Only literal loopback endpoints belonging to servers listening in the same
worker are allowed; explicit client/fetch mocks remain available. The guard
persists through worker teardown and does not replace jsdom DOM/storage.
This is a test-process boundary, **not an OS network sandbox**: it does not
contain browser/subprocess traffic, raw UDP/DNS APIs, native addons, or sockets
opened before setup.
Native reports have
`version:1`, `ready`, `checks`, and source labels; exit 1 indicates a blocker.
Statuses distinguish missing/inaccessible/failed/passed/not_required. The adapter
returns checks, while the native runtime owns schema/exit validation and capture.

Readiness means local preparation, not a completed provider login or product
scenario. E2E checks installed Chromium and local-auth/Stack configuration; it
does not sign in. Authenticated preparation requires `PROJECT_ID` and matching
`VITE_PROJECT_ID`, plus `VITE_PUBLISHABLE_CLIENT_KEY`, even for local auth:
the frontend still constructs StackProvider. The project must also satisfy the
installed Stack SDK constructor (a project UUID, or Stack's internal identifier). For local auth enable **both**
`E2E_LOCAL_AUTH_ENABLED` and `VITE_E2E_LOCAL_AUTH_ENABLED` (`1`, `true`, `yes`,
`on`, ignoring case/outer whitespace). One enabled flag is a blocker, including
when provider credentials are present. Both disabled flags select Stack auth,
using `SECRET_SERVER_KEY` or both `E2E_STACK_EMAIL` and `E2E_STACK_PASSWORD`.
By default, any nonempty `CI` value (including `"false"`) selects Playwright's
production preview, which refuses local auth. Select `E2E_FRONTEND_MODE=development`
explicitly for an isolated local-auth CI run; CI safety/worker policy still applies.
`E2E_FRONTEND_MODE=preview` selects preview outside CI. Invalid mode values are
refused. Use Stack auth for production preview. An explicitly reused
external frontend must independently use a development build for local auth;
doctor cannot inspect its build or configuration.

Doctor and Playwright share bootstrap configuration checks. Native profile/file
resolution feeds doctor and managed commands; explicit empty session values are
preserved. Unmanaged Playwright uses session values before `.env.local` and
`.env` fallbacks for its client/server settings. With no bootstrap credentials
and neither local flag enabled, Playwright retains guest-only coverage, while
E2E doctor reports missing authenticated preparation. Public settings and flags
prove configuration only, not that Stack accepted the project/key or that a
session exists. Playwright must still observe the app's authenticated
`GET /api/workouts` before saving auth state.

Billing access, webhook forwarding, authenticated checkout and
RLS application-policy behavior still require separate scenario verification.
Ordinary preparation does not require Stripe or provision a persistent cluster.

FitTrack keeps its database/role/auth/browser/environment rules in its adapter.
The native manifest protocol supports different codebases without importing
FitTrack, installing Node unless their adapter needs it, or creating a second
worktree manager. Generic resolver/orchestration tests live with worktree-runtime;
FitTrack retains policy and actual native/DB integration coverage.

## Prerequisites and version gate

- Node **24.22.1**, Go **1.26.12**, Bun **1.4.2**, Goose **v3.24.3**.
- A separately built/installed **worktree-runtime protocol 1** native executable,
  available on PATH or selected with `WORKTREE_RUNTIME`. Its Go source, OS tests
  and install lifecycle live outside this repository. Build from that tool's
  source checkout with `go build -o bin/worktree-runtime.exe .` (omit `.exe` on
  POSIX), or use `go install .` there. A versioned release/install channel must
  be established separately; this PR does not vendor or download the tool.
- Windows 10/11 or POSIX. PowerShell and Git Bash invoke the same native runtime.
  No C# compiler, PowerShell compile helper or Process Compose install is needed.
- A running **local PostgreSQL cluster** at `127.0.0.1:55432`. Setup does not
  install/start/upgrade clusters or change their configuration.
- A local owning login with `CREATEDB` (and `CREATEROLE` for first setup), plus
  stable local credentials for the shared restricted `fittrack_app` login.

Production Supabase runs PostgreSQL **17.12.0.000**. Local development and CI
pin the same upstream patch (**17.12 / 170012**) using the official image:

```text
postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7
```

Review release notes and update Compose, CI, the Docker setup guard, and its test
together for deliberate patch updates. Local Docker does not reproduce Supabase
extensions, managed services, or session-pooler behavior. The application's
production session-pooler guard is unchanged; local checks do not prove that parity.

### Shell and TypeScript entry point

Use the same `node scripts/worktree.ts` commands from Git Bash, PowerShell,
or a POSIX shell. The pinned Node 24.22.1 executes the TypeScript directly;
no transpiler, loader, or Bash wrapper is needed. Check `node --version` first.
If your nvm-managed shell selects another version, run `nvm use 24.22.1`.

Set `WORKTREE_RUNTIME` to a native executable path if it is not on PATH. In
PowerShell use `$env:WORKTREE_RUNTIME='C:\path\to\worktree-runtime.exe'`; in
Bash use `export WORKTREE_RUNTIME='/path/to/worktree-runtime'`. The Node command
is a FitTrack adapter: it maps assigned ports/database names and runs setup.
The standalone Go runtime contains the Windows Job Object/exclusive socket
implementation and Unix process groups. Killing the Node adapter closes its
dedicated cancellation pipe to the runtime; it cannot leave supervised writers
behind merely because a package wrapper was killed.

### One shared Docker server

Start this once from one checkout's `server/` directory, then reuse the same
container from all linked worktrees. Set the local owner password in your session:

```bash
export DB_USER='postgres'
export DB_PASSWORD='YOUR_LOCAL_OWNER_PASSWORD'
export DB_NAME='postgres'
export DB_PORT='55432'
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) docker_host='npipe:////./pipe/docker_engine' ;;
  *) docker_host='unix:///var/run/docker.sock' ;;
esac
MSYS_NO_PATHCONV=1 docker --host "$docker_host" compose -p fittrack-local-pg17 up -d postgres
export FITTRACK_LOCAL_POSTGRES_CONTAINER='fittrack-postgres17'
```

The Bash example works in Git Bash and POSIX shells; `MSYS_NO_PATHCONV` keeps
Git Bash from rewriting the Docker endpoint. In PowerShell, set variables with
`$env:NAME='value'` and use `--host npipe:////./pipe/docker_engine`. The helper
supports these local daemons only. It ignores Docker environment/context overrides
when verifying the named container, its exact pinned image, ownership label,
running state, and sole `5432/tcp` publication at `127.0.0.1:55432`. It then
matches the connected server's bridge address/internal port and exact version
`170012`. Native PostgreSQL must report the same patch version and the loopback
address/port directly. Setup never starts or replaces a container itself.

Compose and Make explicitly select the `fittrack-local-pg17` project even when
`COMPOSE_PROJECT_NAME` is inherited. PostgreSQL 17 starts with a fresh
`server/_db-data-pg17` directory. Leave the old PostgreSQL 15 project, container
and `server/_db-data-pg15`, and legacy PostgreSQL 16 `server/_db-data`, intact.
If the old server owns port 55432, coordinate with other worktrees before
stopping it; update any profile that still names `fittrack-postgres15`.
Never point a new major at another major's data directory. No data is copied:
if you need old data, back it up and rehearse a logical restore into a
disposable PG17 database. For rollback, stop the new server and return to the
old checkout/configuration, container and its original data.

If global Goose differs, set `FITTRACK_GOOSE` to a separately installed pinned
executable. On Windows, bound compilation and omit unused database drivers:

```bash
export GOBIN="$(pwd -W)/.worktree/tools"
go install -p=1 -tags='no_mysql,no_sqlite3,no_mssql,no_ydb,no_vertica,no_clickhouse,no_turso' github.com/pressly/goose/v3/cmd/goose@v3.24.3
export FITTRACK_GOOSE="$GOBIN/goose.exe"
```

This installation example uses Git Bash on Windows. On POSIX, use `pwd`
instead of `pwd -W` and omit the `.exe` suffix.

## Setup in each worktree

```bash
node scripts/worktree.ts init
node scripts/worktree.ts status

# Set this in every worktree terminal when using the shared Docker server.
export FITTRACK_LOCAL_POSTGRES_CONTAINER='fittrack-postgres17'
# Supply these through a local secret manager/session, never a committed file.
export FITTRACK_LOCAL_DATABASE_URL='postgresql://LOCAL_OWNER:LOCAL_PASSWORD@127.0.0.1:55432/postgres?sslmode=disable'
export FITTRACK_LOCAL_RUNTIME_DATABASE_URL='postgresql://fittrack_app:STABLE_LOCAL_PASSWORD@127.0.0.1:55432/postgres?sslmode=disable'
node scripts/worktree.ts db setup --major 17
```

In PowerShell, use `$env:NAME='value'` for the same session variables; the
`node scripts/worktree.ts` commands are identical.

Replace placeholders locally; URL-encode special characters in credentials.
Never paste credentials into review artifacts. This workflow needs no production
credential or write.

`init` writes ignored `.worktree/allocation.json` with identity and base port
only. The adapter derives FitTrack's database names and endpoints in memory.
The per-user runtime registry is outside Git; `worktree-runtime status --json`
reports its exact location, active/uncertain runs and optional log paths.
All concurrent sessions must share this registry scope. Concurrent initializers briefly wait for
the lock without stealing it. The canonical checkout path determines the ID;
branch changes keep the allocation, moving the directory does not.

Setup verifies the native or explicitly inspected Docker endpoint, authenticated role, database, and
explicit major before mutations. A PostgreSQL advisory lock in `postgres`
coordinates role/catalog operations across clones throughout setup. Competing
setup fails with a retryable lock message. Existing databases must match both
the owning login and the exact `fittrack-worktree:<id>` comment. Unmarked or
differently owned databases are never adopted. A crash between creation and
marking requires manual ownership verification. Otherwise reruns create only
missing databases and run Goose `up` idempotently. There is no drop/reset command.

| Suffix | Purpose |
| --- | --- |
| `_dev` | Persistent development data; never used by test modes |
| `_test` | Go integration fixtures and destructive RLS-state tests |
| `_rls` | Restricted-role checks, with separate owner/runtime connections |
| `_e2e` | Browser test API data |

Names are `ft_<worktree-id>_<suffix>`. Setup applies this checkout's migrations
and grants to all four databases. Stop wrapped commands before setup; their
run records prevent migrations underneath them. Unwrapped commands cannot
participate in this coordination.

The first setup creates `fittrack_app` only if absent, using the supplied local
runtime password. Later setup authenticates its existing password and checks
restricted attributes/memberships; it **never resets passwords, alters unsafe
existing attributes, or drops the role**. Unsafe or NOLOGIN existing roles need
operator attention. Per-database grants use the provisioning script's
preserve-role mode. Do not run CI's password-reset or ordinary role provisioning
commands against this shared cluster while agents are using it.

## One heavy check at a time

Ports and databases are isolated per worktree, but CPU and memory are not. Two
full Vitest runs on a two-core host take longer than running them in turn and
can push tests past their timeouts. Prefix full test suites, type checks and
builds with the machine-wide lock, from any worktree:

```bash
scripts/heavy.sh bun run --cwd client test
```

The Git hooks already use it for their test suites. Use this script instead of a
private lock file: different lock names do not exclude each other. Keep it
outside `worktree.ts run`, so a waiting command does not hold a mode lock.
Nested calls run directly, and hosts without `flock` run unlocked.

## Commands and cancellation

Each terminal uses its own wrapper, which preserves the current directory:

```bash
# Terminal 1, from server/
node ../scripts/worktree.ts run dev -- go run ./cmd/api
# Terminal 2, from client/ after bun install --frozen-lockfile
node ../scripts/worktree.ts run dev -- bun run dev
# From server/: serialized packages, isolated disposable test database
node ../scripts/worktree.ts run test -- go test -p 1 ./...
# From the worktree root: cancel all its dev commands
node scripts/worktree.ts stop dev
```

`stop` requests cancellation; wait for the original commands to exit before
restarting. Ctrl+C also cancels. `test` and `rls` each hold an exclusive mode
lock until the owned process tree has stopped. Dev API/frontend and E2E
API/Playwright share their respective mode because they use separate ports.
Do not run concurrent destructive E2E suites in one worktree.

The external Go runtime starts its own native supervisor. Windows atomically
places commands in non-breakaway Job Objects with
kill-on-close. Normal root exit, failure, cancellation, and wrapper death also
terminate grandchildren. The supervisor verifies the job is empty before
releasing locks. Windows cancellation is forced, not a POSIX graceful signal.
Commands are noninteractive native executables (`go`, `bun`, `node`); stdin is
closed. `.cmd`/`.bat` and shell expressions are not implicitly interpreted.
Invoke an explicit shell when needed. Arguments use Windows argv quoting.

POSIX retains separate process groups and TERM/KILL cleanup. Deliberately
escaping a POSIX group is outside this guardrail. This is local coordination,
not a security sandbox: arbitrary commands can override variables, and shared
owning roles are not a tenant security boundary.

Do not wrap `make dev`, `make test-*`, or `make migrate-*`; those source
`setenv.sh` and manage Docker. Use the direct commands above. Supply normal app
settings such as `PROJECT_ID` per terminal; setup does not copy `.env` files or
create Stack accounts.

### Pre-push server verification

For outgoing non-documentation `server/` changes, `.husky/pre-push` first runs
`node scripts/worktree.ts doctor --mode test --json` from the checkout root.
This read-only check must validate an **already prepared**, worktree-owned TEST
database. Only then does the hook run, from `server/`:

```bash
node ../scripts/worktree.ts run test -- go test -p 1 -short ./...
```

All Go packages remain selected: `-short` is not a database isolation boundary.
Do not substitute unit mode or raw `go test`, and do not wrap this hook in a
legacy Make target. The hook never sources `setenv.sh`, starts services, runs
migrations, or falls back to an ambient `DATABASE_URL`. Readiness, native
admission, or test failures block the push. Ref deletions, documentation-only
changes and pushes without server changes require no database preparation.
Git inspection failures also block publication. Hook subprocesses receive no
Git ref stdin, and the hook does not stage, stash or reset user changes.
Before native runtime discovery it clears Git's hook-local repository variables
so the `server/` command uses the same checkout allocation; native admission
and managed caller context are preserved.

Before publishing server changes, deliberately prepare **this checkout** using
the prerequisites above: pinned Node/Go/Goose, the installed native runtime,
an operator-approved running local PostgreSQL 17.12 endpoint, and explicit
`FITTRACK_LOCAL_DATABASE_URL` / `FITTRACK_LOCAL_RUNTIME_DATABASE_URL` credentials
(session or selected local profile). Docker users must explicitly select their
approved `FITTRACK_LOCAL_POSTGRES_CONTAINER`; never start an unrelated shared
cluster just to satisfy a push. Do not copy allocation or environment files
from another checkout. Preparation can create/migrate this checkout's owned
databases and must be a separate, intentional action:

```bash
# From the checkout root, in the same configured session used for the push:
node scripts/worktree.ts prepare --mode test --json
node scripts/worktree.ts doctor --mode test --json
# Invoke Git normally, not inside a managed run (the hook owns TEST admission):
git -c core.hooksPath=.husky push -u origin HEAD:refs/heads/YOUR_BRANCH
```

The per-command hook path runs the executable checked-in hook directly, including
in fresh linked worktrees without the ignored Husky `.husky/_` installation.
It does not disable hooks or change global/repository Git configuration.

Keep that approved database available until the hook finishes. A missing
runtime, Node, allocation, credentials or prepared database is a blocker, not a
reason to bypass hooks.

## Ports, frontend, and auth

### Agent status and optional logs

From `server/`, a managed API can capture a new log file in the allocation
directory without introducing Process Compose:

```bash
node ../scripts/worktree.ts run dev --log-file ../.worktree/api.log -- go run ./cmd/api
```

Use a new log filename per invocation; existing files are not overwritten.
`worktree-runtime status --json` reports this checkout's active/uncertain run
IDs, owner PIDs, modes and log paths without command arguments or credentials.
Agents can read the file or capture the normal streamed output themselves.
Multi-service orchestration/readiness is a separate optional extension of the
external tool; it is not required for concurrent worktree isolation.

Ten-port blocks use 21000-29999: dev frontend `+0`, API `+1`, metrics `+2`,
E2E frontend `+3`, API `+4`, metrics `+5`, preview `+6`, three reserved ports.
`init`/`check` probe both address families. Windows uses exclusive native sockets:
Node's `exclusive: true` was observed accepting a conflicting loopback listener
even on pinned Node 24.14.0.

```bash
node scripts/worktree.ts check
```

Stop services before `init`/`check`; use `status` while running. New allocations
skip occupied blocks; existing allocations fail without moving. The registry
does not reserve OS ports after a check. Another program can race startup;
Vite/Playwright use strict ports and the API reports bind failure.

### Authenticated Playwright

For local auth, give `prepare`, the API, and Playwright the same auth settings.
Export them in every shell used below, including the shell that runs `prepare`,
or let the worktree wrapper load this checkout's ignored `server/.env.local`
and `client/.env.local` files. The API reads process env, not `.env` files directly.

- API settings: `PROJECT_ID` and `E2E_LOCAL_AUTH_ENABLED=true`. The wrapper sets `ENVIRONMENT=development`.
- Vite settings: matching `VITE_PROJECT_ID`, `VITE_PUBLISHABLE_CLIENT_KEY`, and `VITE_E2E_LOCAL_AUTH_ENABLED=true`.
- Both `prepare` and Playwright check the project match, public key, both flags,
  and frontend mode. Export `E2E_FRONTEND_MODE=development` for local auth,
  including when `CI` is set. Preview requires both flags off and Stack auth
  credentials (`SECRET_SERVER_KEY` or both `E2E_STACK_EMAIL` and `E2E_STACK_PASSWORD`).

With client dependencies and Playwright Chromium installed, prepare from the
repository root, then start the API and run Playwright in separate terminals:

```bash
node scripts/worktree.ts prepare --mode e2e --json
# API terminal, from server/:
node ../scripts/worktree.ts run e2e -- go run ./cmd/api
# Playwright terminal, from client/, after the API is ready:
node ../scripts/worktree.ts run e2e -- bun run test:e2e
# When done, from the repository root:
node scripts/worktree.ts stop e2e
```

Playwright owns the E2E frontend with existing-server reuse disabled. If testing
preview with Stack auth, build the assets under the same `e2e` environment.
The wrapper aligns `APP_BASE_URL`, `API_PROXY_TARGET`, `E2E_BASE_URL`, and
`E2E_LOCAL_AUTH_API_BASE_URL`, and forces browser requests to same-origin `/api`.

After HTTP readiness, Playwright allows 120 seconds to launch Chromium, open
the landing page, see **Browse exercise history** and close the probe page
before guest tests or sign-in. Check `browser-startup.json` in the first project’s output directory for
the elapsed time and failure category. Module or page failures stop setup
before authentication. Scenario and API timeouts are separate.
With Playwright Chromium installed, run `bun run test:browser-startup` from
`client/` for the isolated browser fixtures. Unit tests run separately.

`rls` uses the runtime URL for `_rls`, retains the owning `ADMIN_DATABASE_URL`,
and enables RLS enforcement. Use CI's dedicated restricted checks, not the full
Go suite or migrations. Separate browser profiles/Playwright contexts are still
needed for independent localhost cookies. External Stack authentication may
require allowlisting the actual allocated origins.

## Recovery and verification

Locks/run records are never automatically stolen. After a hard kill, inspect
`owner.json` in the reported registry directory, verify the owned supervisor
and tree are gone, then remove only the exact stale mode lock/run record. PID
reuse means a live PID alone does not prove ownership. If uncertain, keep the
record. Never kill by process-name/port wildcard. Old allocations survive
worktree deletion/moves until explicitly reviewed.

After installing the pinned client dependencies, type-check the adapter and
test files from the repository root:

```bash
node client/node_modules/typescript/bin/tsc -p scripts/tsconfig.json
node --test scripts/worktree.test.ts
```

With `WORKTREE_RUNTIME` pointing to the separately built executable, also run
`node --test scripts/worktree.runtime.test.ts` for the real Node-to-Go boundary,
wrapper death, orphan cleanup, and log capture. The tool owns its generic
Windows/Linux lifecycle and allocation suite in its own source repository.

Node strips types at runtime; the separate strict TypeScript check runs in CI.
The standalone tool owns native process/socket and real clone/worktree lifecycle
tests (`go test ./...` in its source checkout). FitTrack's Node suite owns URL,
RLS and service-endpoint mapping.

References: [atomic Job Object assignment](https://devblogs.microsoft.com/oldnewthing/20230209-00/?p=107812),
[Job Object lifecycle](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects),
[PostgreSQL version policy](https://www.postgresql.org/support/versioning/).
