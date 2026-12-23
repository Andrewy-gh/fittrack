# FitTrack for iPhone · timer prototype

One exercise, on one iPhone (iOS 17+). No login, API, app groups, remote push or third-party dependencies. Only the current workout and plan are saved locally. **Reset** discards the workout; **New Workout** replaces the finished log. Nothing is saved to your FitTrack account.

## Install from your MacBook

1. Install Xcode with iOS support for your phone’s OS version. Sign in under **Xcode → Settings → Apple Accounts**. Connect the iPhone, unlock it and trust the Mac. If prompted, enable **Settings → Privacy & Security → Developer Mode** on the phone and restart it.
2. Open **FitTrack.xcodeproj** (not `Package.swift`). Select the blue FitTrack project. For **both** targets, **FitTrack** and **FitTrackLive**, open **Signing & Capabilities**, keep automatic signing enabled and select the same **Personal Team**. If a bundle ID is unavailable, change `FITTRACK_BUNDLE_ID` in `Signing.xcconfig` to a unique reverse-domain ID; the extension inherits it with `.live` appended.
3. Select the **FitTrack** scheme and your iPhone as the run destination. Press **⌘R**. If iOS asks, trust the developer under **Settings → General → VPN & Device Management**. With free signing, run from Xcode again every seven days. Keep the same bundle IDs and don’t delete the app between installs.

## First workout: four sets with 10-second rests

- Tap **Enable rest alerts** and allow notifications. Start with Focus and Silent mode off. Allow Live Activities if asked. **Edit plan** changes the exercise, weight, reps, sets and rest length before starting.
- Tap **Start Set**, lock the phone and wake the screen. Authenticate with Face ID without swiping up. Tap **Finish Set** on the Live Activity. The countdown starts. At zero, expect a local **Rest over** notification, not an automatic start.
- Wait five more seconds. Tap **Start Set** on the Live Activity. Open FitTrack and check that set 1 has about 15 seconds of rest and set 2 started at your tap.
- Finish set 2, switch to another app, and touch and hold the rest notification. Select **Start Set**. A normal tap on the banner only opens FitTrack. Finish set 3, start set 4 early, and verify that no old alert arrives. Finishing the last set ends the activity with no final rest.
- Also try **Reset** during rest. Repeat after disconnecting from Xcode and launching from the Home Screen so the debugger doesn't keep the process awake. Use ordinary app switching, not force quit.

The standard iPhone 14 uses the Lock Screen, not Dynamic Island. Exercise details are visible there. iOS controls alert delivery, sounds, notification previews and authentication. This uses normal local notifications, **not** alarms that bypass Focus or Silent mode. No auto-start, backdating or rest extensions.

## Developer checks

From this directory, `swift test` tests the clock, including stale actions and restoration. On a Mac, check both iOS targets without signing:

```sh
xcodebuild -project FitTrack.xcodeproj -scheme FitTrack \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

`Clock/Workout.swift` owns timing. The app process handles all actions, including `LiveActivityIntent`, and publishes the resulting snapshot to the widget. The widget displays system-rendered dates rather than running a background timer. Each transition invalidates the old button and notification token.
