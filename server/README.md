# FitTrack API

Go API backed by PostgreSQL. Routes are registered in
[`internal/app/routes.go`](internal/app/routes.go), settings are read in
[`internal/config/config.go`](internal/config/config.go), and commands are in the
[Makefile](Makefile) (`make help`).

## Quick Start

For one checkout. Concurrent worktrees must use the [worktree setup](../docs/worktrees.md).

```bash
cp setenv.example.sh setenv.sh   # used by make dev and make migrate-*
cp .env.example .env             # used by local tools and integration tests
go install github.com/pressly/goose/v3/cmd/goose@v3.24.3
go install github.com/air-verse/air@v1.65.1
export PATH="$HOME/go/bin:$PATH"
# Edit setenv.sh first: set PROJECT_ID to your Stack project. The placeholder starts, but sign-in fails.
make dev
```

`make dev` starts PostgreSQL in Docker, applies migrations and runs the API with
hot reload. The API reads only its process environment, not `.env`. See the
[environment reference](../docs/environment.md) for optional settings.

If PostgreSQL rejects your credentials, compare them with the ones the container
was first created with. Do not delete its data directory to fix this.

## Tests

- `make test-fast`: short suite without the database package. The pre-commit hook runs it.
- `make test-integration`: full suite against this worktree's test database. First run
  `node scripts/worktree.ts prepare --mode test --json` from the repository root.
- `make test` and `make test-short` do not isolate their database.

CI also runs [restricted-role checks](scripts/README.md), which the general suite does not replace.

## AI chat

Model selection is in [`internal/config/ai_chat.go`](internal/config/ai_chat.go).
Chat accepts only models with a context budget there, so add a budget before
using a new model ID.

`go run ./cmd/gemini-smoke` sends one real request to Gemini.

Background recovery stays off until both `INNGEST_EVENT_KEY` and
`INNGEST_SIGNING_KEY` are set. To run it locally, also set `INNGEST_DEV=1` and
start `inngest dev` in another terminal.

A proxy in front of the API must not buffer the chat stream (`text/event-stream`).

### Scenario sweep

This calls real, billed providers:

```bash
go run ./cmd/ai-chat-scenario-sweep -mode two_turn -scenarios prompt-03,prompt-12
go run ./cmd/ai-chat-scenario-sweep -mode two_turn -with-data-fixtures
go run ./cmd/ai-chat-scenario-sweep -h
```

It uses the API's chat model for answers and Gemini as the independent judge, so a
Gemini key is needed even when testing another model. Without the judge, some
scores fall back to matching terms and say `(term-list fallback)`.

Reports and a run log go to the ignored `tmp/ai-chat-scenario-sweeps/`. Check the
log before paying for another run. `operational_error` means a provider problem,
not bad assistant behavior. Reviewed results are in [`evals/baselines`](evals/baselines).
