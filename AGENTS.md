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

The Fly preview (`Deploy Review App / review_app`) is optional unless explicitly
required by branch rules or the user. Once review, required CI and relevant
verification pass on the current head, do not wait to merge solely for a queued,
running or timed-out Fly deployment. Report its actual status, not a pass.
Investigate migration, build, image and readiness failures before merging.
See [preview operations](docs/environment.md#preview-operations).
