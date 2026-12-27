# Concurrent linked worktrees

Creating a Git worktree does not isolate its ports or databases. Prepare each
one before starting services or tests. A single checkout can use the
[server quick start](../server/README.md#quick-start) instead.

`node scripts/worktree.ts` is an adapter for the separately installed
**worktree-runtime** Go CLI, which owns allocation, locks and process cleanup.
Its source is not in this repository. Put it on PATH or set `WORKTREE_RUNTIME`
to the executable. The adapter, [`worktree-runtime.json`](../worktree-runtime.json)
and [`server/cmd/worktree-db`](../server/cmd/worktree-db) define FitTrack's rules.

## Requirements

- Node (`.node-version`), Go (`server/go.mod`), Bun 1.4.5 and Goose v3.24.3.
  Set `FITTRACK_GOOSE` if another Goose version is on PATH.
- PostgreSQL 17.12 at `127.0.0.1:55432`. Setup never starts or upgrades it.
- Two local URLs, from your session or an ignored `server/.env.local`:

```bash
export FITTRACK_LOCAL_DATABASE_URL='postgresql://LOCAL_OWNER:PASSWORD@127.0.0.1:55432/postgres?sslmode=disable'
export FITTRACK_LOCAL_RUNTIME_DATABASE_URL='postgresql://fittrack_app:PASSWORD@127.0.0.1:55432/postgres?sslmode=disable'
```

The owner needs `CREATEDB`, plus `CREATEROLE` the first time. Remote hosts are
refused. Never copy `.worktree/` or env files from another checkout.

To start the shared Docker server once, from one checkout's `server/`:

```bash
export DB_USER=postgres DB_PASSWORD='LOCAL_OWNER_PASSWORD' DB_NAME=postgres DB_PORT=55432
docker compose -p fittrack-local-pg17 up -d postgres
```

Then set `FITTRACK_LOCAL_POSTGRES_CONTAINER=fittrack-postgres17` in every
worktree session. Do not stop or replace this server while other worktrees use it,
and never point it at another major version's data directory.

## Prepare and run

Before `dev`, `e2e` or `unit`, install the client dependencies. `dev` and `e2e` also need
`PROJECT_ID`, from your session or `server/.env.local`; the frontend needs the settings in
[`client/.env.example`](../client/.env.example). From the worktree root:

```bash
bun install --cwd client --frozen-lockfile
node scripts/worktree.ts prepare --mode dev --json   # allocate, create databases, migrate, check
node scripts/worktree.ts doctor --mode dev --json    # check only
node scripts/worktree.ts status                      # ports and database names
```

| Mode | Use | Database |
| --- | --- | --- |
| `dev` | API and frontend | `ft_<id>_dev` |
| `test` | Go integration tests | `ft_<id>_test` |
| `rls` | Restricted-role checks, not the full Go suite | `ft_<id>_rls` |
| `e2e` | Playwright | `ft_<id>_e2e` |
| `unit` | Vitest and generators; database and Stripe credentials removed | None |

Setup creates and migrates all four databases. It refuses databases it does not
own and never resets an existing `fittrack_app` password. There is no drop command.

Run each command through the wrapper from its own directory:

```bash
# server/
node ../scripts/worktree.ts run dev -- go run ./cmd/api
node ../scripts/worktree.ts run test -- go test -p 1 ./...
# client/
node ../scripts/worktree.ts run dev -- bun run dev
node ../scripts/worktree.ts run unit -- bun run test -- --maxWorkers=1
# root
node scripts/worktree.ts stop dev
```

- Do not wrap Make targets that source `setenv.sh`, such as `make dev` or `make migrate-up`.
- `test` and `rls` runs are exclusive within a worktree.
- Commands must be native executables, not `.cmd` files or shell expressions.
- Prefix full suites, type checks and builds with
  [`scripts/heavy.sh`](../scripts/heavy.sh), outside `worktree.ts run`. Two at
  once can push tests past their timeouts.
- If a run looks stale, check `worktree-runtime status --json`. Do not remove a
  lock or kill a process unless you have confirmed it belongs to this worktree.

## Pushing server changes

The pre-push hook runs `doctor --mode test`, then the short Go suite against this
worktree's test database. It never prepares anything. Run
`node scripts/worktree.ts prepare --mode test --json` first, in the same session
you push from.

A new worktree has no installed hooks, and Git skips them silently. Push with the
checked-in hook instead:

```bash
git -c core.hooksPath=.husky push -u origin HEAD
```

Do not bypass the hook when that check fails.

## Authenticated Playwright

Put these in the ignored env files, or export them in every shell used below:

- `server/.env.local`: `PROJECT_ID` and `E2E_LOCAL_AUTH_ENABLED=true`
- `client/.env.local`: the matching `VITE_PROJECT_ID`,
  `VITE_PUBLISHABLE_CLIENT_KEY` and `VITE_E2E_LOCAL_AUTH_ENABLED=true`

Local auth needs both flags and the Vite development server. Set
`E2E_FRONTEND_MODE=development` when `CI` is set. For production preview, turn both
flags off and supply `SECRET_SERVER_KEY`, or `E2E_STACK_EMAIL` and
`E2E_STACK_PASSWORD`.

```bash
# root
node scripts/worktree.ts prepare --mode e2e --json
# server/
node ../scripts/worktree.ts run e2e -- go run ./cmd/api
# client/, once the API is ready
node ../scripts/worktree.ts run e2e -- bun run test:e2e
# root
node scripts/worktree.ts stop e2e
```

With no auth configured, Playwright runs guest coverage only. That is not
evidence that authenticated flows work.

## Separate Supabase PostgreSQL on Windows

[`bootstrap-local-pg17.ps1`](../scripts/bootstrap-local-pg17.ps1) creates a
Supabase PostgreSQL 17.12 container for one worktree on port 26432. It needs
PowerShell 7, the pinned image already pulled and Goose at
`.worktree/bin/goose.exe`. It refuses existing containers, volumes and env files.
Then select its profile and prepare as usual:

```powershell
$env:WORKTREE_PROFILE = (Resolve-Path .worktree/pg17-profile.json).Path
node scripts/worktree.ts prepare --mode test --json
```
