import SwiftUI

struct AlertSettingsPage: View {
    @Environment(\.openURL) private var openURL
    @State private var isTestSent = false
    private let alerts = AlertCenter.shared

    var body: some View {
        let settings = alerts.settings
        Page {
            PageTitle("Timer alerts")
            Text("Alerts reach your Lock Screen, Apple Watch and headphones, even while FitTrack is closed. Saved on this iPhone.")
                .caption()
            permission
            group {
                toggle("Timer alerts", "All rest and carry alerts", \.enabled)
            }
            Group {
                group("When rest ends") {
                    choice("Heads-up", "Before your target", \.headsUp, [0, 5, 10, 15, 20, 30]) {
                        $0 == 0 ? "Off" : "\($0)s before"
                    }
                    divider
                    toggle("Rest over", "Exactly at your target", \.restOver)
                    divider
                    choice("Remind me again", "If you haven’t started", \.reminderInterval, [0, 30, 60, 120, 180]) {
                        $0 == 0 ? "Off" : "Every \(clockText(Double($0)))"
                    }
                    if settings.reminderInterval > 0 {
                        divider
                        choice("Stop after", nil, \.reminderCount, [1, 2, 3, 5]) { count($0, "reminder") }
                    }
                    divider
                    toggle("Carry target", "When a timed carry reaches its goal", \.carryTarget)
                }
                group("Sound and feel") {
                    sounds
                    divider
                    toggle("Vibrate in the app", "iPhone settings decide while it’s closed", \.haptics)
                    divider
                    toggle("Banner in the app", "Off plays the sound only", \.bannerInApp)
                }
                group("On the Lock Screen") {
                    toggle("Show exercise and weight", "Off keeps your next set private", \.showsDetails)
                    if alerts.supportsTimeSensitive {
                        divider
                        toggle("Break through Focus", "Deliver during Do Not Disturb", \.timeSensitive)
                    }
                    divider
                    choice("Add-rest button", "On each alert", \.extraRest, [15, 30, 60, 90]) { "+\($0)s" }
                }
            }
            .disabled(!settings.enabled)
            .opacity(settings.enabled ? 1 : 0.5)
            group("Rest") {
                choice("Default rest", "For exercises without their own target", \.defaultRest, restChoices(including: settings.defaultRest)) {
                    clockText(Double($0))
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    Task {
                        await alerts.sendTest()
                        isTestSent = !alerts.isDenied
                    }
                } label: { Label("Send a test alert", systemImage: "bell.badge") }
                    .buttonStyle(.fit(.outline, large: true, fullWidth: true))
                Text(isTestSent
                     ? "Arriving in five seconds. Lock your iPhone to see it there."
                     : "Lock your iPhone after tapping to check how it sounds and looks.").caption()
                if let problem = alerts.problem { ErrorText(problem) }
            }
        }
        .task { await alerts.refreshAuthorization() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            Task { await alerts.refreshAuthorization() }
        }
    }

    @ViewBuilder private var permission: some View {
        if alerts.isDenied {
            VStack(alignment: .leading, spacing: 10) {
                Text("Notifications are off for FitTrack").font(.headline)
                Text("Your timers still run. Turn notifications on in iPhone Settings to hear when rest ends.").caption()
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
                .buttonStyle(.fit(.primary))
            }
            .foregroundStyle(.ink)
            .card(border: .brand.opacity(0.4))
        } else if alerts.needsPermission {
            VStack(alignment: .leading, spacing: 10) {
                Text("Allow alerts").font(.headline)
                Text("iOS will ask once. You can change your mind in Settings.").caption()
                Button("Allow notifications") { Task { await alerts.requestPermission() } }.buttonStyle(.fit(.primary))
            }
            .foregroundStyle(.ink)
            .card(border: .brand.opacity(0.4))
        } else if !alerts.systemAllowsSound, alerts.settings.sound != .silent {
            Notice(text: "Sounds are off for FitTrack in iPhone Settings, so alerts will be silent.")
        }
        if let problem = WorkoutSession.shared.activityProblem { Notice(text: problem) }
    }

    private var sounds: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Alert sound").font(.subheadline.weight(.medium)).padding(.bottom, 4)
            ForEach(AlertSettings.Sound.allCases) { sound in
                Button {
                    alerts.update { $0.sound = sound }
                    alerts.play(sound)
                } label: {
                    HStack {
                        Text(sound.label).font(.subheadline)
                        Spacer()
                        if alerts.settings.sound == sound {
                            Image(systemName: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(.brandText)
                        }
                    }
                    .frame(minHeight: 40)
                    .contentShape(.rect)
                }
                .buttonStyle(.row)
                .accessibilityAddTraits(alerts.settings.sound == sound ? .isSelected : [])
                .accessibilityHint(sound == .silent ? "" : "Plays a preview")
            }
        }
    }

    // MARK: Rows

    private var divider: some View { Divider().overlay(.line) }

    private func group(_ title: String? = nil, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let title { Text(title).font(.headline).foregroundStyle(.ink).accessibilityAddTraits(.isHeader) }
            VStack(alignment: .leading, spacing: 14) { content() }.foregroundStyle(.ink).card()
        }
    }

    private func label(_ title: String, _ detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.subheadline.weight(.medium))
            if let detail { Text(detail).font(.caption).foregroundStyle(.faint) }
        }
    }

    private func toggle(_ title: String, _ detail: String, _ path: WritableKeyPath<AlertSettings, Bool>) -> some View {
        Toggle(isOn: Binding { alerts.settings[keyPath: path] } set: { value in
            alerts.update { $0[keyPath: path] = value }
        }) { label(title, detail) }
            .tint(.brand)
    }

    private func choice(
        _ title: String, _ detail: String?, _ path: WritableKeyPath<AlertSettings, Int>, _ options: [Int],
        name: @escaping (Int) -> String
    ) -> some View {
        HStack {
            label(title, detail)
            Spacer()
            Menu {
                Picker(title, selection: Binding { alerts.settings[keyPath: path] } set: { value in
                    alerts.update { $0[keyPath: path] = value }
                }) {
                    ForEach(options, id: \.self) { Text(name($0)).tag($0) }
                }
            } label: { SelectLabel(text: name(alerts.settings[keyPath: path])) }
        }
    }
}
