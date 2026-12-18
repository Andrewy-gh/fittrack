# Vitest import costs after Vite 8

FitTrack at `ca5b960e` (#486), Windows, Node 24.22.1, Bun 1.4.2, Vite 8.4.1,
Vitest 5.1.2. Measurements taken December 18, 2026.

**Try the `date-fns/format` subpath in `client/src/lib/utils.ts` first.**
The shared utility imports the package entry point for one formatter. Even the
`formatWeight` test loads it. Keep the current isolation and setup hooks.

## Full suite

Each run used one worker and created 83 separate jsdom environments. Other
worktrees were active on this machine. The original ticket's 307 seconds and
46% imports are historical context. Absolute times varied substantially here.

| Run | Elapsed | Vitest import share | Collection | Setup | jsdom | Passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 772.13 s | 43% | 346.67 s | 43.39 s | 224.15 s | 515/516 |
| 2 | 498.67 s | 42% | 211.78 s | 28.57 s | 151.80 s | 516/516 |
| 3 | 429.01 s | 40% | 165.98 s | 27.16 s | 139.59 s | 516/516 |

Run 1 hit the five-second test timeout in `src/lib/local-storage-browser.test.ts`.
Both unchanged repeats passed. Use runs 2 and 3 for comparison. Vitest reports
import share against tracked time. Raw collection includes suite callbacks and
waiting for transforms. Neither figure estimates achievable savings.

### Where the time went

Paths below are relative to `client/`. These are summed module self times from
the two passing runs. Each file contributes at most one record per entry point.
External packages include their internal dependency work. The recorded caller
shows which module loaded the entry first, so another caller could still need it.
Avoid adding these times to the phase totals above.

| Entry point | Files per run | Run 2 | Run 3 | Recorded caller |
| --- | ---: | ---: | ---: | --- |
| date-fns | 53 | 111.89 s | 106.31 s | `src/lib/utils.ts` in 43, 10 through other modules |
| react-day-picker | 4 | 45.67 s | 17.85 s | `src/components/form/date-picker.tsx` |
| @testing-library/jest-dom/vitest | 83 | 13.82 s | 13.09 s | `tests/setup.ts` |
| @testing-library/react | 83 | 12.68 s | 12.10 s | `tests/setup.ts` |
| sonner | 32 | 4.86 s | 4.28 s | `src/lib/errors.ts` in 27 |
| recharts | 6 | 4.61 s | 3.99 s | `src/components/charts/chart-bar-metric.tsx` |

## Ranked recommendations

1. **Pursue the formatter subpath.** The five-file trial below saved about
   10 seconds per run. Before adopting it, repeat the full suite with the
   change and check date formatting and the production build. The sample
   deliberately selects affected files. Other files can still load the root
   package through workout, analytics or chart imports.
2. **Investigate the calendar only if more speed is needed.** Four files
   load the picker, with large run-to-run variation. Measure prebundling
   `react-day-picker` in Vitest against cold and warm runs before changing
   production loading. Keep real calendar interactions covered.
3. **Leave shared setup alone.** Jest DOM and React Testing Library explain
   about 25–27 seconds of setup. Many tests already use them, so moving
   imports can shift time into collection. A separate setup for pure tests
   adds maintenance and risks missed cleanup. Preserve the network guard,
   localStorage reset, React cleanup, matcher registration, credential
   overrides and per-file isolation. Defer chart and toast changes given
   their small cost on both passing runs.

### Controlled formatter trial

Run the same profiled command below four times, appending these five filters
to the command each time and saving a distinct JSONL file per run.

```text
src/lib/utils.test.ts src/lib/local-storage.test.ts src/components/reload-prompt.test.tsx src/components/pwa-install-prompt.test.tsx src/features/home/components/how-it-works.test.tsx
```

Use the original import for A. For B, change only
`import { format } from "date-fns"` to `import { format } from "date-fns/format"`
in `src/lib/utils.ts`. Run A, B, B, A to check for a simple warm-cache effect.
The last A restores the baseline. All four runs passed 22/22 tests.

| Run | Elapsed | Collection | Formatter entry self time |
| --- | ---: | ---: | ---: |
| A1 | 24.26 s | 10.71 s | 10.05 s |
| B1 | 14.49 s | 1.51 s | 0.77 s |
| B2 | 14.15 s | 1.37 s | 0.73 s |
| A2 | 24.07 s | 10.87 s | 10.21 s |

## Reproduce the profile

Use the locked client dependencies and the [unit worktree setup](worktrees.md).
From the repository root with the pinned tools on PATH, run the following in PowerShell.

```powershell
Set-Location client
bun install --frozen-lockfile
node ../scripts/worktree.ts prepare --mode unit --json
```

After preparation reports ready, save this temporary reporter as `client/profile.mjs`.

```js
import { appendFileSync } from "node:fs"
export default class Profile {
  onTestModuleEnd(m) {
    appendFileSync("../.worktree/profile.jsonl",
      JSON.stringify({ file: m.relativeModuleId, stats: m.diagnostic() }) + "\n")
  }
}
```

From `client/`, start with no existing profile output. Keep the same checkout and
cache between runs. Move each output before repeating because the reporter appends.

```powershell
foreach ($i in 1,2,3) {
  node ../scripts/worktree.ts run unit -- node node_modules/vitest/vitest.mjs run --maxWorkers=1 --experimental.importDurations.limit=500 --reporter=default --reporter=./profile.mjs
  $code = $LASTEXITCODE
  Rename-Item ../.worktree/profile.jsonl "p$i.jsonl" -ErrorAction Stop
  if ($code) { Write-Warning "Run $i failed. Inspect separately." }
}
```

Read elapsed time and pass counts from the default reporter. To rank individual
imports, save this as `client/summarize.py` and run
`python summarize.py ../.worktree/p2.jsonl ../.worktree/p3.jsonl`.
Remove the two temporary scripts after profiling. Keep the raw logs local.

```python
import collections, json, sys

for path in sys.argv[1:]:
    with open(path, encoding="utf-8") as stream:
        rows = [json.loads(line)["stats"] for line in stream]
    print(path, len(rows), "files")
    for field in ("collectDuration", "setupDuration", "environmentSetupDuration"):
        print(field, round(sum(row[field] for row in rows) / 1000, 2))
    times, callers = collections.Counter(), collections.defaultdict(collections.Counter)
    print("max entries", max(len(row["importDurations"]) for row in rows))
    for row in rows:
        for name, entry in row["importDurations"].items():
            times[name] += entry["selfTime"]
            callers[name][entry.get("importer")] += 1
    for name, ms in times.most_common(12):
        print(round(ms / 1000, 2), sum(callers[name].values()), name, callers[name].most_common(3))
```
