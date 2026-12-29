# Architecture Guidance

For concurrent linked worktrees, follow [worktree setup](docs/worktrees.md)
before starting services/tests. Creating a worktree alone does not isolate ports or databases.

For environment, deployment or credential work, consult `~/.config/fittrack/operations.md` if present. Keep its contents private.

- Prefer deep modules: a boundary should hide meaningfully more complexity than the interface it adds.
- Do not split or merge modules by file length alone.
- Avoid shallow wrappers, pass-through hooks, pass-through components, pass-through services, and speculative abstractions.
- Favor feature-local boundaries that reduce reader knowledge and keep schema or workflow changes local.
- PR review question: does this change reduce the number of places or files a reader must understand for one behavior?

## iPhone web QA

For Safari or Home Screen keyboard tests, load the `fittrack-web-iphone-qa` skill
before building. On Simulator, check for visible onscreen keys first.
See [iOS keyboard checks](docs/ios-keyboard.md) for the procedure.

## Shipping FitTrack

Changes to risky files automatically trigger a Fly practice deploy. Add the
`practice-deploy` label for other changes that need one. Before merging, wait for
`Require practice deploy` on the current head and resolve any failures.
See [preview operations](docs/environment.md#preview-operations).
Agents must get Andy's approval before bypassing failed required checks.
