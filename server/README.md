## Development

### Quick Start

1. Create the local env files in this folder:

```bash
cp setenv.example.sh setenv.sh
cp .env.example .env
```

2. Update `setenv.sh` and `.env` with your local values.

- `setenv.sh` powers `make dev`, `make migrate-up`, `make migrate-down`, and `make test-short`
- `.env` is handy for local integration tests, Playwright setup helpers, and AI smoke testing

3. Install goose and air:

```bash
go install github.com/pressly/goose/v3/cmd/goose@v3.24.3
go install github.com/air-verse/air@v1.65.1
export PATH="$HOME/go/bin:$PATH"
```

4. Run the complete development environment:

```bash
make dev
```

That's it! This single command will:

- ✅ Load environment variables from `setenv.sh`
- ✅ Check prerequisites (docker, docker compose, goose, air)
- ✅ Start the PostgreSQL database container
- ✅ Wait for the database to be ready
- ✅ Apply pending database migrations
- ✅ Start the hot-reload development server with air

### Manual Setup (Advanced)

If you prefer to run steps individually:

1. Load environment variables:

```bash
source ./setenv.sh
```

2. Start database:

```bash
docker compose --project-name fittrack-local-pg17 up -d postgres
```

3. Initialize the database (first time only):

```bash
make migrate-up
```

4. Start development server:

```bash
air
# OR build and run manually:
go run ./cmd/api
```

### Gemini Smoke Test

From `server/`, run:

```bash
go run ./cmd/gemini-smoke
```

Expected env var: `GEMINI_API_KEY` or `GOOGLE_API_KEY`

Optional env var: `GEMINI_MODEL` (defaults to `googleai/gemini-2.5-flash`). Chat requires an exact model profile in `internal/config/ai_chat.go`; a new model ID needs an explicit budget before use.

Chat admission uses an application safety envelope, **not an exact provider token count**: 256 KiB for Gemini Flash, 128 KiB for Luna. Inside the locked transaction it charges escaped UTF-8 bytes for the prompt, every stored message, the rendered training/system instructions, plus framing and a 16 KiB tool-schema allowance checked at runtime initialization. Both profiles reserve 32 KiB each for output and tool growth. Over-budget admission returns HTTP 413 without storing the turn or spending a trial prompt; the client restores the input and suggests starting a new conversation. Nothing is trimmed to fit. Later provider calls recheck the actual serialized request including tool results; exceeding that request budget or the tool-turn limit retains the charge. Other definitive failures before any assistant text or draft restore the prompt to the trial subscription that paid for it. Stopping a run retains the charge.

The command respects existing shell env first, then loads `server/.env` and `server/setenv.sh` if present. It sends one real Genkit request to Gemini, times out after 20 seconds, and prints a short model response to stdout.

### AI Chat Scenario Sweep

From `server/`, run real-provider AI chat scenario evals with:

```bash
# Full single-turn default pack
go run ./cmd/ai-chat-scenario-sweep -mode single_turn

# Full two-turn default pack
go run ./cmd/ai-chat-scenario-sweep -mode two_turn

# Selected two-turn single scenario
go run ./cmd/ai-chat-scenario-sweep -mode two_turn -scenario prompt-03

# Selected two-turn batch
go run ./cmd/ai-chat-scenario-sweep -mode two_turn -scenarios prompt-03,prompt-04,prompt-12
```

Generation uses the [API chat model selection](#ai-chat-runtime): Gemini by
default (`GEMINI_API_KEY` or `GOOGLE_API_KEY`), or Luna when
`AI_CHAT_PRIMARY_MODEL=openai/gpt-6-luna` and `OPENAI_API_KEY` are set.
The Gemini key is still needed if using the independent Gemini judge or
opting into Gemini generation fallback with `AI_CHAT_FALLBACK=gemini`.

Other optional env vars:

- `GEMINI_MODEL` selects the Gemini judge. It also selects generation if
  `AI_CHAT_PRIMARY_MODEL` is unset, and selects the fallback model if Gemini
  fallback is enabled for Luna. The only profiled Gemini generation model is
  `googleai/gemini-2.5-flash`; generation rejects unprofiled models. For a
  judge-only comparison against a Gemini baseline, explicitly set
  `AI_CHAT_PRIMARY_MODEL=googleai/gemini-2.5-flash` and vary only `GEMINI_MODEL`.
  If the baseline uses Luna, keep Luna as primary and Gemini fallback off
  throughout the comparison.
- `FITTRACK_AI_CHAT_SWEEP_OUT` to override the JSON report path
- `FITTRACK_AI_CHAT_SWEEP_LOG` to override the append-only JSONL run log path

Optional flags:

- `-mode single_turn` runs one assistant turn for each default scenario
- `-mode two_turn` answers configured follow-up questions after the assistant asks one
- `-scenario prompt-03` runs one scenario id from the default pack
- `-scenarios prompt-03,prompt-04,prompt-12` runs selected scenario ids while preserving default-pack order
- `-from prompt-03 -to prompt-08` runs an inclusive contiguous id range in default-pack order
- `-scenario-delay 75s` pauses between selected scenarios to reduce Gemini per-minute rate-limit noise; single-scenario runs skip the delay
- `-timeout 15m` limits the full sweep wall-clock runtime; lower it for quick checks or raise it for slower provider runs

The command writes a JSON report to `FITTRACK_AI_CHAT_SWEEP_OUT` when set, otherwise to `server/tmp/ai-chat-scenario-sweeps/fittrack-ai-chat-scenario-sweep.json` from the repo. It also appends a compact JSONL run entry to `FITTRACK_AI_CHAT_SWEEP_LOG` when set, otherwise to `server/tmp/ai-chat-scenario-sweeps/fittrack-ai-chat-scenario-sweep-runs.jsonl`; each log entry includes the mode, model, selected scenario ids, git branch, git commit, dirty-worktree flag, summary, and compact per-scenario outcomes. The summary includes structured draft count, follow-up count, text-only count, error count, and conversion rates so model or prompt changes can be compared across runs. Each scenario result also includes `expected_outcome`, `passed`, `score_status`, and `score_reason` so the report can tell correct refusals and follow-up behavior apart from raw draft conversion. Provider issues such as quota limits, retry exhaustion, and context deadlines are marked as `operational_error`, not assistant behavior failures. When scenario selection flags are used, `scenario_count`, summary totals, pass/fail counts, results, and stderr progress include only the selected scenarios.

For narrow-scope scenarios, the sweep uses an independent Gemini LLM judge, even when Luna generates the response. It checks semantics that phrase lists made brittle: refusing meal-plan requests, redirecting to a supported workout focus, narrowing to one workout/session, and asking the user to choose the first workout/session when needed. Judge calls run at temperature 0 and must return strict JSON. If the judge is unavailable or cannot produce a valid verdict after one retry, scoring falls back to the legacy term lists and the score reason includes `(term-list fallback)`. Full reports and compact JSONL entries include `narrow_scope_judge` when the judge produced a verdict.

Before starting another incremental provider run, inspect `server/tmp/ai-chat-scenario-sweeps/fittrack-ai-chat-scenario-sweep-runs.jsonl` and choose scenarios that are missing, stale for the current git commit, or previously marked `operational_error`. The `server/tmp/ai-chat-scenario-sweeps/` directory is gitignored so local reports and ledgers stay available to the next agent without being committed.

### AI Chat Runtime

With no explicit `AI_CHAT_PRIMARY_MODEL`, the live API uses `GEMINI_MODEL`
(default `googleai/gemini-2.5-flash`) for generation, with `GEMINI_API_KEY` or
`GOOGLE_API_KEY`. `googleai/gemini-2.5-flash` is the only profiled Gemini
model; set it explicitly as the primary to keep Gemini generation independent
of `GEMINI_MODEL`. Set `AI_CHAT_PRIMARY_MODEL=openai/gpt-6-luna` and
`OPENAI_API_KEY` to select Luna instead. Gemini generation fallback from Luna
is opt-in and still requires a profiled Gemini model. See the
[environment reference](../docs/environment.md#local-app-runtime). The Gemini
smoke command still only exercises Gemini.

Manual training profile settings saves intentionally clear chat provenance: `source_conversation_id` and `source_message_id` only reference the chat message that last wrote the profile via AI.

For local development, keep using the existing server env workflow:

1. Put values in your shell, `server/.env`, or `server/setenv.sh`
2. Source `setenv.sh` (or otherwise export env) before `go run ./cmd/api` or `make dev`

The API server itself reads process env. It does not introduce a chat-only env file loader.

### AI Chat Recovery In Dev

Background AI chat recovery uses Inngest. In local development, recovery stays disabled until both `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` are set.

To run recovery locally:

1. Export the Inngest env vars in `setenv.sh` or your shell.
2. Set `INNGEST_DEV=1` to use Inngest's default local dev server address (`http://127.0.0.1:8288`).
   You can also set `INNGEST_DEV` to an explicit URL if your dev server is running elsewhere.
3. Start the Inngest dev server in another terminal:

```bash
inngest dev
```

4. Start the API:

```bash
make dev
```

Notes:

- If `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` are not both set, `POST /api/ai/conversations/{id}/messages/recover` returns `503`.
- `GET /inngest` should respond once recovery is configured and the handler is mounted.

### Stripe Premium AI Chat In Dev

Premium access is currently for AI chat only. See the root [Stripe Billing](../docs/stripe-billing.md) guide for checkout setup, local webhook testing, subscription access rules, and trial prompt behavior.

### Required vs Optional Variables

Required to boot the API:

- `DATABASE_URL`
- `PROJECT_ID`

Common optional variables:

- `PORT` (default `8080`)
- `LOG_LEVEL` (default `info`)
- `ENVIRONMENT` (default `development`)
- `RATE_LIMIT_RPM` (default `100`)
- `ALLOWED_ORIGINS`
- `DB_MAX_CONNS`, `DB_MIN_CONNS`, `DB_MAX_CONN_IDLE`, `DB_MAX_CONN_LIFE`, `DB_HEALTHCHECK`
- `METRICS_USERNAME`, `METRICS_PASSWORD`
- `GEMINI_API_KEY` or `GOOGLE_API_KEY`
- `GEMINI_MODEL`
- `AI_CHAT_TRACE_LOGS=true` to temporarily enable verbose AI chat stream timing logs while debugging
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PREMIUM_PRICE_ID`, `APP_BASE_URL`, `AI_CHAT_TRIAL_PROMPT_CAP` for Stripe-hosted premium AI chat billing
- `E2E_LOCAL_AUTH_ENABLED` to enable the local-only Playwright auth bootstrap in `development`
- `E2E_LOCAL_AUTH_USER_ID`, `E2E_LOCAL_AUTH_EMAIL`, `E2E_LOCAL_AUTH_DISPLAY_NAME` to override the deterministic local test user
- `SECRET_SERVER_KEY` for Playwright's server-side auth bootstrap

### Local Playwright Auth Bootstrap

Local structured-chat E2E runs can avoid manual Google or GitHub login.

Follow the [authenticated Playwright setup](../docs/worktrees.md#authenticated-playwright)
for both processes. The API must receive `PROJECT_ID` and
`E2E_LOCAL_AUTH_ENABLED=true` in its process environment. The worktree wrapper
can load `server/.env.local`; an unmanaged `go run` does not load that file.
For `make dev`, export the settings in `setenv.sh`. The `E2E_LOCAL_AUTH_USER_ID`,
`E2E_LOCAL_AUTH_EMAIL`, and `E2E_LOCAL_AUTH_DISPLAY_NAME` overrides are optional.

This local-only path is tightly gated:

- it only turns on when `ENVIRONMENT=development`
- it requires `E2E_LOCAL_AUTH_ENABLED=true`
- it only accepts the one configured local E2E user id
- it grants `ai_chatbot` with `source='local_e2e_auth'`, which is intentionally separate from Stripe billing grants

When enabled, the server exposes two dev-only helpers:

- `POST /dev/e2e/auth/bootstrap`
- `POST /dev/e2e/ai-chat/conversations`

Playwright uses them to:

- ensure the local test user exists
- grant `ai_chatbot` feature access
- seed a persisted AI chat conversation with `latest_workout_draft`

### AI Chat API

The structured workout chat slice exposes persisted chat endpoints under `/api/ai/*`:

- `POST /api/ai/conversations`
- `GET /api/ai/conversations/{id}`
- `POST /api/ai/conversations/{id}/messages/stream`
- `POST /api/ai/conversations/{id}/messages/recover`
- `POST /api/ai/chat/telemetry` (one event)
- `POST /api/ai/chat/telemetry/batch` (two related events, one fresh cohort lookup)

`GET /api/ai/conversations/{id}` also returns the conversation's `latest_workout_draft` when the assistant has produced a structured workout draft for that thread.

The stream endpoint is authenticated fetch-based SSE:

- preflight failures return normal JSON errors with non-2xx status
- successful requests switch to `text/event-stream`
- post-start failures emit SSE `error` events
- streaming assistant text is snapshotted into app-owned storage during long runs so a dropped client can reload persisted partial progress
- the client recovery path is still storage-backed inspection, not live SSE replay; interrupted sessions poll the persisted conversation until the run reaches a terminal state
- stale `streaming` runs older than the stream timeout grace window are auto-failed before a new send starts, which prevents a permanently blocked conversation after an interrupted server-side run
- `POST /api/ai/conversations/{id}/messages/recover` returns `503` until background recovery is configured
- interrupted runs can enqueue background recovery through Inngest when both `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` are configured

Proxy note:

- reverse proxies must not buffer the SSE response path
- the handler already sends `X-Accel-Buffering: no`
- keep `text/event-stream` passthrough enabled if you add nginx or another proxy in front

### Configuration

The `make dev` command supports these environment variables:

- `DB_SERVICE` (default: "postgres") - Docker service name for PostgreSQL
- `DB_READY_TIMEOUT` (default: 90) - Seconds to wait for database readiness
- `AIR_CMD` (default: "air") - Command to run for hot-reload development

Example:

```bash
make DB_READY_TIMEOUT=60 dev
```

### Troubleshooting

**Database connection issues:**

```bash
# Check database logs
docker compose --project-name fittrack-local-pg17 logs postgres

# Check database health
docker compose --project-name fittrack-local-pg17 ps
```

**Missing goose:**

```bash
go install github.com/pressly/goose/v3/cmd/goose@v3.24.3
export PATH="$HOME/go/bin:$PATH"
```

**Postgres auth failures after changing DB_USER/DB_PASSWORD or switching branches:**

PostgreSQL 17.12 uses the dedicated `fittrack-local-pg17` Compose project,
`fittrack-postgres17` container, and fresh `server/_db-data-pg17` storage.
Make targets explicitly select that project even if `COMPOSE_PROJECT_NAME`
is inherited. Leave the old PG15 and PG16 containers and data directories
intact. Do not delete data to repair an authentication error: verify the
selected container and its original initialization credentials.

See [worktree setup and rollback](../docs/worktrees.md) before switching
servers or transferring any existing data. Concurrent worktrees use the documented wrapper commands;
legacy Make targets operate the shared server and must not be wrapped in a
worktree command.

**Missing air:**

```bash
# Install via Go
go install github.com/air-verse/air@v1.65.1

# Or via Homebrew (macOS)
brew install air
```

### Available Commands

```bash
make help              # Show all available commands
make dev               # Complete dev setup: env → docker up → wait DB → migrate → air
make build             # Compile the project
make run               # Run the compiled binary
make swagger           # Generate OpenAPI documentation
make sqlc              # Generate SQL code from query.sql
make test              # Run all tests
make test-fast         # Run the quick short suite without the DB package
make test-short        # Start the local DB and run the short suite
make test-integration  # Run the full suite on the prepared isolated worktree TEST database
make vet               # Run go vet
make migrate-up        # Apply all pending migrations
make migrate-down      # Rollback last migration
make migrate-create    # Create a new migration file (NAME=<name>)
make docker-down       # Stop PostgreSQL container
make clean             # Clean build files and cache
```

Use `make test-fast` for the quick short-mode check used by pre-commit. For the
full DB-backed suite, first follow [worktree setup](../docs/worktrees.md) and run
`node scripts/worktree.ts prepare --mode test --json` from the repository root;
then run `make test-integration` from `server/` without wrapping Make itself.
The target checks readiness and admits a managed TEST run as the database's
owning login on `ft_<worktree-id>_test`; it does not start services or prepare
databases. CI instead runs the full suite as `test_user` against its disposable
`fittrack_test`; restricted `fittrack_app` checks use a separate RLS database.
`make test` and `make test-short` are legacy/unmanaged entry points and do not
provide that isolation; the catalog storage test refuses an unowned target.

