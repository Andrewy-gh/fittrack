# Architecture Guidance

For concurrent linked worktrees, follow [worktree setup](docs/worktrees.md)
before starting services/tests. Creating a worktree alone does not isolate ports or databases.

For environment, deployment or credential work, consult `~/.config/fittrack/operations.md` if present. Keep its contents private.

- Prefer deep modules: a boundary should hide meaningfully more complexity than the interface it adds.
- Do not split or merge modules by file length alone.
- Avoid shallow wrappers, pass-through hooks, pass-through components, pass-through services, and speculative abstractions.
- Favor feature-local boundaries that reduce reader knowledge and keep schema or workflow changes local.
- PR review question: does this change reduce the number of places or files a reader must understand for one behavior?

## Shipping FitTrack

Add the `practice-deploy` label before merging changes to database migrations,
Dockerfile, fly.toml, deploy or preview workflows, server startup or shutdown,
health checks, required environment settings, or runtime versions (Go, Bun, or
the base image). Other PRs don't need a Fly preview. For labeled PRs, wait for
`Deploy Review App / review_app` on the current head and fix deployment failures
before merging. See [preview operations](docs/environment.md#preview-operations).
