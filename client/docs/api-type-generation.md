# API type generation

The TypeScript client is generated from Go Swagger annotations. After changing Go
request types or route annotations, run from the repository root:

```bash
bun install --cwd client --frozen-lockfile
bun run --cwd client api:generate
bun run --cwd client api:check
bun run --cwd client tsc
```

No running API or database is needed. In a linked worktree, run these through
[unit mode](../../docs/worktrees.md#prepare-and-run).

Review and commit the output with the source change:

```bash
git add server/docs/swagger.json server/docs/swagger.yaml client/src/client
```

- Never edit those files by hand. Fix the Go annotation and regenerate.
- `server/docs/docs.go` is handwritten, despite its location.
- `bun run openapi-ts` alone reads the existing spec and misses backend changes.
- The pre-commit hook regenerates when needed, but never stages. If it stops, review
  the output, stage it and commit again.
- Put invalidation and other app behavior in feature API modules. Base URL and auth
  are set in [`client-config.ts`](../src/lib/api/client-config.ts).

[`scripts/api-contract.mjs`](../../scripts/api-contract.mjs) runs the generator, and CI
runs `api:check` on every pull request that changes code.
