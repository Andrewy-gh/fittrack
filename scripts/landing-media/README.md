# Refresh the “How it works” phone demos

Playwright captures the built guest app with a fixed UTC clock, local workout history and a 390 × 844 viewport at 2×. HyperFrames renders these states, timed tap cues and measured scrolls to silent 60 fps H.264. Only the six clips and their WebP posters ship; the app, Docker build and CI do not install or execute this package.

## One-time setup

Use the repo's Node and Bun versions, plus `ffmpeg` (with `libwebp`) and `ffprobe` on PATH. From the repo root:

```sh
cd scripts/landing-media
bun install --frozen-lockfile --ignore-scripts
bunx playwright install chromium
cd ../../client
bun install --frozen-lockfile
```

## From `client/`

```sh
bun run media:generate          # fresh build and all six variants
# Open ../.worktree/landing-media/review.html in a browser.
bun run media:publish           # copy that exact selection into public/media/how-it-works
```

For a smaller change, use `bun run media:generate log`, review, then `bun run media:publish log`. Use the same scene names in the same order for both commands (`log`, `repeat`, `review`). `media:capture` aliases generation, not publication. Publication only updates the checkout, never a deployment. Rebuild before previewing `dist`.

The standalone review includes both themes and starts on the posters. Check tap placement, chart data, text, loading states and the final hold at the site's 0.65× speed. Use the speed selector or video controls for closer inspection. Publication checks that the candidate files still match the review. Keep the HTML outside the worktree if you need it after cleanup.

- **App or workflow change:** update semantic actions and ready states in `capture.mjs` if needed. Regenerate from the app. The browser intercepts requests locally; no FitTrack server, account, API or database is required.
- **Timing or motion only:** edit the shot times in `render.mjs` or gestures in `scene.html`, then run `bun run media:render log` to reuse cached captures. Review and publish as above. Times are source-video seconds; tap coordinates and scroll destinations come from the UI, not the timeline.
- **Backup cleanup warning:** the command reports the installed group and the leftover backup path. Verify the installed files, then remove the backup before replacing that group again.
- **Interrupted run:** only one generator may use this worktree at once. Before removing a stale `../.worktree/landing-media/running` lock, confirm no media command is running. Look beside it for `previous-how-it-works` or `previous-captures`. If the corresponding `public/media/how-it-works` or `../.worktree/landing-media/captures` directory is missing, move the backup back into place. If both exist, verify the replacement before removing the old backup. Then remove the stale lock and regenerate.

## README images

The README selects `docs/media/fittrack-pwa-{light,dark}.webp` and `docs/media/fittrack-analytics-{light,dark}.webp` by theme.

To refresh the three-phone overview (`fittrack-pwa-{light,dark}.webp`), capture the same guest session in both themes with standalone navigation enabled, a 396 × 760 CSS pixel viewport and 2× scale. Seed a year of varied demo workouts so the activity calendar fills the phone. Use the Workouts list, Bench Press during rest and Analytics, in that order. Keep the floating navigation visible on each screen. The phone frames and status bars are presentation artwork, not part of the app.

To refresh the Analytics showcase (`fittrack-analytics-{light,dark}.webp`), capture the same 26-week synthetic guest history (ending on a complete week so the final weekly bar does not drop) in both themes at 2× scale: stack the 26-column Activity calendar (412 px inner width so the grid aligns edge-to-edge with no right whitespace) above the `6M` Weekly Volume bar chart without phone chrome or controls.

Use the same framing and synthetic data in both themes and check the full README markup at narrow mobile and desktop GitHub widths. The optional `bun run media:readme` command exports the legacy landing poster strips and GIF, not these README images.
