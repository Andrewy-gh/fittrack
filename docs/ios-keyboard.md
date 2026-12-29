# Check FitTrack’s keyboard on iOS Simulator

On 2026-12-28, an iPhone 17 Simulator running iOS 27.3 returned **false**
for `"virtualKeyboard" in navigator` in both Safari and the installed Home
Screen app. Both were secure contexts. Keep the visual viewport check in
[useOnscreenKeyboard](../client/src/components/nav/use-onscreen-keyboard.ts)
and check [dialog positioning](../client/src/components/ui/use-visual-viewport.ts)
separately when retesting.

## Run the guest app

Use a Mac with Xcode and an iPhone Simulator runtime. No phone, account or
database is needed. From the repository root, use an unused loopback port
for this [worktree](worktrees.md). The probe below changes only the built
HTML. Rebuild to remove it. Use a fresh port for each build so a previous
service worker cannot serve an older page.

```sh
bun install --cwd client --frozen-lockfile
cd client
../scripts/heavy.sh bun run build
cat >>dist/index.html <<'HTML'
<script>
const probe = document.createElement("div")
probe.style.cssText = "position:fixed;top:20%;left:0;z-index:2147483647;background:black;color:white;font:12px monospace;pointer-events:none"
document.body.append(probe)
setInterval(() => {
  probe.textContent = "standalone=" + !!navigator.standalone + " secure=" + isSecureContext + " VK=" + ("virtualKeyboard" in navigator) + " h=" + Math.round(visualViewport.height)
}, 200)
</script>
HTML
bunx --bun vite preview --host 127.0.0.1 --port 43871 --strictPort
```

1. Open `http://127.0.0.1:43871/` in Simulator Safari. Check for
   `standalone=false secure=true`. Record `VK` and the resting height in CSS pixels.
2. In Safari’s page menu choose **Share → View More → Add to Home Screen**.
   Leave **Open as Web App** on, tap **Add**, then launch FitTrack from its
   icon. Verify `standalone=true secure=true` and record the same readings.
3. Repeat the checks below in each mode. If only the accessory strip appears,
   disconnect **Connect Hardware Keyboard** in Simulator’s **I/O → Keyboard**
   menu. Confirm the actual keys appear and the viewport shrinks before
   assessing layout. Restore the previous setting afterward.

## Exercise both layouts

- Choose **Try the workout demo → New Workout → Add Exercise**. Focus search.
  Safari uses a top menu. In the installed app watch whether navigation leaves
  the bottom edge while typing and returns after dismissal.
- Select **Bench Press → Set reps**. In **Next set**, tap Weight and enter
  `42.5` with the decimal keypad. Switch to Reps and enter `8` with the
  numeric keypad. Check that the focused field stays visible, that **Update
  set** is reachable and that the summary reads **42.5 lb × 8 reps**.
- Stop the preview with Ctrl+C and shut down the Simulator when finished.

## Observations on iOS 27.3

Safari showed the top menu and no FitTrack bottom bar. The installed app
showed its bottom bar. In both modes the Next set dialog accepted the two
values and Update set produced the expected summary. With the hardware
keyboard connected, only the accessory strip appeared. The viewport stayed
at 714 CSS pixels in Safari and 812 in the installed app. This run did not
verify the software keypads or navigation and dialog layout under occlusion.
