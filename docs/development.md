# Development Guide

This guide covers the repo-level workflow for running FitTrack locally and keeping backend and frontend contracts in sync.

## Worktree-local development

For concurrent linked worktrees sharing a local PostgreSQL server, see the
[worktree setup guide](worktrees.md). Run its `prepare --mode dev` and
`run` commands in each worktree; creating a worktree alone is not setup. PostgreSQL
17.12 (`170012`) is pinned for local development and CI; the guide includes the
shared Docker startup, version checks, and safe fresh-storage transition.

## Quick Start and Commands

For a single checkout, use the [server quick start](../server/README.md#quick-start)
and [client setup](../client/README.md#getting-started). The [server Make targets](../server/README.md#available-commands)
and [client scripts](../client/README.md#available-commands) are listed with their respective tools.
Do not wrap Make lifecycle targets such as `make dev` or `make migrate-up`
inside managed worktree commands. After signing in, open `/chat` to test AI chat.

## API Type Workflow

Follow [API type generation](../client/docs/api-type-generation.md) after changing Go request types or route annotations. It lists the pinned generator, worktree commands, verification steps and exact files to commit. Keep handwritten files in `server/docs` separate from generated output.

## Local Structured Chat E2E

Use the [authenticated Playwright setup](worktrees.md#authenticated-playwright)
for both the API and Playwright processes. In the client command, add the
[structured chat test filter](../client/README.md#local-structured-chat-e2e).
The test uses a deterministic local user with `ai_chatbot` access, seeds a
persisted chat with a structured workout draft, and imports it into `/workouts/new`.
Playwright must see the app's authenticated `GET /api/workouts` before saving
auth state; a successful bootstrap or an existing auth file is not proof.

With no auth configured, a clean checkout still runs guest checks and reports
that authenticated coverage is unverified. If a previous
`client/tests/e2e/.auth/stack.json` exists, setup stops: configure fresh auth or
archive the old file before a guest-only run. Failed readiness leaves existing
state untouched.

## Landing and README Media

The [landing media guide](../scripts/landing-media/README.md) covers the isolated renderer setup, prerequisites and recovery. From `client/`, run `bun run media:generate` to build and capture all three guest flows in both themes. Open `../.worktree/landing-media/review.html`, then run `bun run media:publish` to copy the reviewed clips and posters into `public/media/how-it-works/`. For a subset, pass the same scene names to both commands (for example, `log repeat`).

The README uses two static [PWA images](../scripts/landing-media/README.md#readme-images), separate from the landing clips. Publishing clips does not change the README.

## Checks Before Handoff

Run the relevant repo-defined checks:

- Backend: [prepare TEST mode](worktrees.md) from the repository root, then run `make test-integration` in `server/`. The suite uses this worktree's owning login against `ft_<worktree-id>_test`, not its development database or the restricted `fittrack_app` role. Restricted-role checks run separately in RLS mode. Legacy `make test` does not select or verify an isolated test database.
- Frontend: `bun run lint && bun run knip && bun run knip:production && bun run test && bun run tsc` (use [isolated unit mode](worktrees.md#shared-runtime-profiles-and-readiness) for the Vitest command in a linked worktree).
- Check links and commands for documentation changes; run the relevant build or generation checks when production output is affected.
