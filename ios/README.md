# FitTrack for iPhone

The FitTrack web app as a native SwiftUI app for iOS 17 and later, with rest timers that reach the Lock Screen. No third-party dependencies.

Sign in to use your FitTrack account on `fittrack.fly.dev`, or tap **Try the workout demo** to work with sample data that stays on the phone. `FitTrackAPIBaseURL` in `App/Info.plist` sets the server.

## Update a registered iPhone

On the Mac that manages this phone, run `fittrack-install` from any directory.
Keep the paired iPhone on the same network and unlock it if prompted. Finish or
pause the workout first. A set in progress or a draft edited in the last 15
minutes defers installation. Never delete the installed app to get past a check.

The command fetches the latest `prototype/ios-swiftui` commit. Local edits
and unmerged PRs stay on the Mac. An already current install is skipped. After
signing both targets and verifying installation on the phone, the service uses
that exact revision for subsequent renewals. A merge alone leaves the phone as is.

Check the registered commit, profile expiration, service and phone separately.

```sh
root="$HOME/Library/Application Support/FitTrackRenewal"
python3 -B "$root/renew.py" --status
launchctl print "gui/$(id -u)/local.fittrack.renewal"
python3 -B "$root/renew.py" --check
```

If Wi-Fi drops after the install receipt arrives, reconnect and rerun
`fittrack-install` to finish verification. The hourly agent can also finish it.
If the phone has an unexpected installation, preserve it and check the source
and receipt before re-registering. For setup or recovery, see
`automation/fittrack-renewal/README.md` in the dotfiles checkout.

## First install without automatic renewal

Direct Xcode installs bypass the renewal service. Use the steps below on an
unmanaged device. For a managed first install follow the dotfiles setup guide
so you retain the installation receipt.

1. Install Xcode 16 or later with iOS support for your phone’s OS version. Sign in under **Xcode → Settings → Apple Accounts**. Connect the iPhone, unlock it and trust the Mac. If prompted, enable **Settings → Privacy & Security → Developer Mode** on the phone and restart it.
2. Open **FitTrack.xcodeproj** (not `Package.swift`). For **both** the **FitTrack** and **FitTrackLive** targets, open **Signing & Capabilities**, keep automatic signing enabled and select the same **Personal Team**. If a bundle ID is unavailable, change `FITTRACK_BUNDLE_ID` in `Signing.xcconfig`. The extension adds `.live` to it.
3. Select the **FitTrack** scheme and your iPhone, then press **⌘R**. If iOS asks, trust the developer under **Settings → General → VPN & Device Management**. With free signing, run from Xcode again every seven days. Don’t delete the app between installs, because that also deletes an unsaved workout.

## Rest alerts

Open them from the bell beside **Today's Sets**, from a new workout, or from **Account → Timer alerts**.

| Setting | Default |
| --- | --- |
| Heads-up before rest ends | 10 seconds |
| Alert when rest is over | On |
| Reminders if you haven’t started | 2, a minute apart |
| Alert when a timed carry reaches its target | On |
| Sound | FitTrack chime (or bell, pulse, system, none) |
| Vibrate and show a banner while the app is open | On |
| Show the exercise and weight | On |
| Add-rest button on each alert | 30 seconds |
| Default rest target | 1:30 |

Alerts and the Live Activity can start the next set or change the rest without opening the app. Tapping an alert only opens the timer. Alerts are local notifications, so they work offline, and iOS still applies Silent mode and Focus. **Break through Focus** appears only when the app is signed with the Time Sensitive Notifications capability.

## Check on a real iPhone

The simulator tests don’t cover these:

- Sign in with each method you use, then log a workout and check it on the web.
- Start a set, lock the phone, and use **Finish**, **−15s**, **+15s** and **Start** on the Lock Screen.
- Let a rest run out with the phone locked. Expect the heads-up, **Rest over**, then the reminders. Touch and hold an alert to start the set or add rest.
- Repeat after launching from the Home Screen, because the debugger keeps the app awake.

## Code

- `Core` has the timer, alert schedule, API models, statistics and demo data. It only needs Foundation, so `swift test` also runs on Linux.
- `App` has the screens, one folder per feature. `Timer/WorkoutSession.swift` owns the workout in progress. Every tap, on any surface, goes through it and is saved before iOS is updated.
- `Shared` has the Live Activity’s state and buttons. `Live` draws it.
- `UITests` drives the demo in a simulator, including real notifications, and attaches screenshots.

Xcode picks up files added to these folders. The **iOS** workflow builds the app, runs both test suites and uploads the screenshots. To run the same checks on a Mac:

```sh
swift test
xcodebuild -project FitTrack.xcodeproj -scheme FitTrack \
  -destination 'platform=iOS Simulator,name=iPhone 16 Pro' CODE_SIGNING_ALLOWED=NO test
```

## Not here yet

Exercise demonstrations, which use a WebGL player on the web, and training guidance, which is off by default there. The app keeps one workout in progress at a time. Approving a new connected assistant still happens in the browser.
