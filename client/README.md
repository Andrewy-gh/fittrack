# FitTrack Client

React, Vite, TypeScript, TanStack Router and Tailwind. Scripts are in
[`package.json`](package.json).

## Getting Started

```bash
cp .env.example .env   # set VITE_PROJECT_ID and VITE_PUBLISHABLE_CLIENT_KEY
bun install
bun run prepare        # optional Git hooks; bunfig.toml skips install scripts
bun run dev            # http://localhost:5173, proxies /api to :8080
```

Concurrent worktrees must use the [worktree setup](../docs/worktrees.md), which
assigns ports. Servers fail if their port is taken rather than choosing another.

Routes live in `src/routes/`, and the router plugin generates the route tree.
After changing Go request types or route annotations, follow
[API type generation](docs/api-type-generation.md). Never edit `src/client/` by hand.

## Checks

```bash
bun run fmt:check && bun run lint && bun run knip && bun run knip:production
bun run tsc
bun run test
bun run test:guardrails   # custom lint rules and their fixtures
bun run test:pwa          # build, then check the manifest and service worker
```

`vitest.config.ts` lists the tests that share a Node worker. Add a file there only
if it needs no DOM and leaves no state behind.

[`vite.config.js`](vite.config.js) owns the app manifest and offline caching. API
responses are not cached, so signed-in features do not work offline.

## Browser support

FitTrack targets **Chrome 111+, Edge 111+, Firefox 128+, Safari 16.4+, and iOS Safari 16.4+**.
This matches Tailwind CSS v4's browser floor and iOS Web Push (iOS 16.4+), and covers ES2023
non-mutating array methods (`toSorted`, `toReversed`, `toSpliced`, `with`, `findLast`).
The target list is configured explicitly in [`vite.config.js`](vite.config.js) (`build.target`)
and paired with `ES2023.Array` in [`tsconfig.json`](tsconfig.json).

## Browser tests

- **Signed-in tests** (`tests/e2e/auth/`): use the
  [authenticated setup](../docs/worktrees.md#authenticated-playwright). For one test, run
  `node ../scripts/worktree.ts run e2e -- bun run test:e2e -- tests/e2e/auth/structured-workout-chat-import.test.ts`.
  CI runs the whole directory with `bun run test:e2e:auth` and fails on skipped or flaky tests.
- **Guest smoke tests** (`tests/e2e/smoke/`): need no API, login or database.

```bash
bunx playwright install chromium firefox webkit   # add --with-deps on Linux
bun run test:e2e:smoke
```

To match CI, build first and set `E2E_FRONTEND_MODE=preview`. These emulate touch and
WebKit. They do not prove behavior on a real phone, in Safari or with a screen reader.
