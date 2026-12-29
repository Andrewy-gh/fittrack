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
   select the running simulator in Xcode 27.3’s [Device Hub](https://developer.apple.com/documentation/xcode/interacting-with-your-app-in-device-hub)
   and choose **Device → Keyboard → Toggle Software Keyboard**. Confirm the
   actual keys appear and the viewport shrinks before assessing layout.
   Restore the previous setting afterward.

## Exercise both layouts

1. In the installed app, tap **Exercises**. Focus search, observe the navigation
   bar, then dismiss the keyboard with the checkmark and tap **Workouts**.
   In Safari, choose **Try the workout demo** to reach Workouts.
2. In each mode choose **New Workout → Add Exercise**. Focus search and
   select **Bench Press → Set reps**. If resuming a draft, open Bench Press
   and tap the next set summary instead.
3. In **Next set**, tap Weight and enter `42.5` with the decimal keypad.
   Switch to Reps and tap `8` on the numeric keypad. Check that the focused
   field is visible and tap **Update set** with the keypad still open.
4. Stop the preview with Ctrl+C and shut down the Simulator when finished.

## Observations on iOS 27.3

- **Safari** used the top menu and had no FitTrack bottom bar. The visual
  viewport measured 714 CSS pixels at rest, 384 with the Choose Exercise
  search keyboard and 410 with the set keypads. The dialog moved up and
  kept both fields and Update set above Safari’s address pill and toolbar.
- **Home Screen** navigation moved from the bottom to the top of the
  Exercises page while search had the keyboard open (812 to 416 CSS pixels).
  Dismissing it restored the bottom bar and the original height. The set
  dialog fit above the keyboard toolbar without a navigation bar in the way.
- **Both modes** showed a decimal point for Weight and digits only for Reps.
  Tapping the onscreen keys and then Update set closed the dialog and
  displayed **42.5 lb × 8 reps**.
