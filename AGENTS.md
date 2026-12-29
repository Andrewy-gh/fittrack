# Architecture Guidance

For concurrent linked worktrees, follow [worktree setup](docs/worktrees.md)
before starting services/tests. Creating a worktree alone does not isolate ports or databases.

For environment, deployment or credential work, consult `~/.config/fittrack/operations.md` if present. Keep its contents private.

- Prefer deep modules: a boundary should hide meaningfully more complexity than the interface it adds.
- Do not split or merge modules by file length alone.
- Avoid shallow wrappers, pass-through hooks, pass-through components, pass-through services, and speculative abstractions.
- Favor feature-local boundaries that reduce reader knowledge and keep schema or workflow changes local.
- PR review question: does this change reduce the number of places or files a reader must understand for one behavior?

## iOS Simulator QA

For interactive Simulator tests, load `ios-simulator-qa` first. For keyboard
tests, confirm onscreen keys are visible before building. For Safari and Home
Screen tests, also use `fittrack-web-iphone-qa` and the
[iOS keyboard guide](docs/ios-keyboard.md).

## Shipping FitTrack

Changes to risky files automatically trigger a Fly practice deploy. Add the
`practice-deploy` label for other changes that need one. Before merging, wait for
`Require practice deploy` on the current head and resolve any failures.
See [preview operations](docs/environment.md#preview-operations).
Agents must get Andy's approval before bypassing failed required checks.
