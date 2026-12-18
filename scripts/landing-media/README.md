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
- **Optional README images and GIF:** use `bun run media:readme` with `CAPTURE_BASE_URL` pointing to the local production preview as described in `scripts/capture-landing-media.mjs`. This is separate from publishing the landing media.
