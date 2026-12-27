import Foundation

/// How FitTrack signals rest. Stored per device, like the web app's timer alerts.
struct AlertSettings: Codable, Equatable, Sendable {
    enum Sound: String, Codable, CaseIterable, Identifiable, Sendable {
        case chime, bell, pulse, system, silent

        var id: Self { self }
        var label: String {
            switch self {
            case .chime: "FitTrack chime"
            case .bell: "Bell"
            case .pulse: "Pulse"
            case .system: "System default"
            case .silent: "None"
            }
        }
        /// A sound bundled with the app.
        var file: String? {
            switch self {
            case .chime, .bell, .pulse: "\(rawValue).wav"
            case .system, .silent: nil
            }
        }
    }

    var enabled = true
    var restOver = true
    /// Seconds before the target. Zero turns the heads-up off.
    var headsUp = 10
    /// Seconds between reminders once rest runs over. Zero turns them off.
    var reminderInterval = 60
    var reminderCount = 2
    var carryTarget = true
    var sound = Sound.chime
    /// Applies while FitTrack is open. iOS decides for alerts in the background.
    var haptics = true
    var bannerInApp = true
    /// Off hides the exercise and weights from alerts on the Lock Screen.
    var showsDetails = true
    var timeSensitive = true
    /// Seconds added by the button on an alert.
    var extraRest = 30
    var defaultRest = 90

    init() {}

    /// Settings saved by an older build keep every value they had.
    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        func read<T: Decodable>(_ key: CodingKeys, _ fallback: T) -> T {
            (try? values.decodeIfPresent(T.self, forKey: key)) ?? fallback
        }
        let base = AlertSettings()
        enabled = read(.enabled, base.enabled)
        restOver = read(.restOver, base.restOver)
        headsUp = read(.headsUp, base.headsUp)
        reminderInterval = read(.reminderInterval, base.reminderInterval)
        reminderCount = read(.reminderCount, base.reminderCount)
        carryTarget = read(.carryTarget, base.carryTarget)
        sound = read(.sound, base.sound)
        haptics = read(.haptics, base.haptics)
        bannerInApp = read(.bannerInApp, base.bannerInApp)
        showsDetails = read(.showsDetails, base.showsDetails)
        timeSensitive = read(.timeSensitive, base.timeSensitive)
        extraRest = read(.extraRest, base.extraRest)
        defaultRest = read(.defaultRest, base.defaultRest)
    }
}

struct TimerAlert: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case headsUp, restOver, reminder(Int), carryTarget

        var suffix: String {
            switch self {
            case .headsUp: "heads-up"
            case .restOver: "rest-over"
            case .reminder(let number): "reminder-\(number)"
            case .carryTarget: "carry-target"
            }
        }
    }

    let kind: Kind
    /// The step this alert belongs to. Its buttons only act on that step.
    let token: String
    let date: Date
    let title: String
    let body: String
    /// Whether the alert can start the coming set without opening the app.
    let canStart: Bool

    var id: String { "\(token).\(kind.suffix)" }
}

extension AlertSettings {
    /// Every alert the draft needs from now on. Scheduling is a pure function of
    /// the draft, so pausing, adjusting or starting early just replaces the plan.
    func alerts(for draft: WorkoutDraft?, after now: Date) -> [TimerAlert] {
        guard enabled, let draft, let clock = draft.clock, !clock.isPaused else { return [] }
        var alerts: [TimerAlert] = []
        switch clock.phase {
        case .ready:
            break
        case .active(let active):
            if carryTarget, active.effort.kind == .carry, let target = active.effort.carryTarget {
                alerts.append(TimerAlert(
                    kind: .carryTarget, token: clock.token, date: clock.date(active.start + Double(target)),
                    title: "Carry target reached",
                    body: showsDetails
                        ? [draft.exercise(active.exercise)?.name, active.effort.summary]
                            .compactMap { $0 }.joined(separator: " · ")
                        : "Your timed set reached its target.",
                    canStart: false
                ))
            }
        case .rest(let rest):
            let over = clock.date(rest.end + Double(rest.target))
            let next = draft.upcoming
            let detail = next.map { "Next: \($0.name) · \($0.label) · \($0.effort.summary)" }
            func add(_ kind: TimerAlert.Kind, _ date: Date, _ title: String, _ plain: String) {
                alerts.append(TimerAlert(
                    kind: kind, token: clock.token, date: date, title: title,
                    body: showsDetails ? detail ?? plain : plain,
                    canStart: draft.canStart(at: date) && next?.effort.isComplete == true
                ))
            }
            // A heads-up that lands as the rest begins says nothing useful.
            if headsUp > 0, rest.target >= headsUp + 5 {
                add(.headsUp, over.addingTimeInterval(Double(-headsUp)), "\(headsUp) seconds left", "Get ready for your next set.")
            }
            if restOver {
                add(.restOver, over, "Rest over", "Time for your next set.")
            }
            if reminderInterval > 0, reminderCount > 0 {
                for number in 1...reminderCount {
                    let late = number * reminderInterval
                    add(
                        .reminder(number), over.addingTimeInterval(Double(late)),
                        "Still resting · \(clockText(Double(late))) over", "Your next set is waiting."
                    )
                }
            }
        }
        return alerts.filter { $0.date > now }
    }

    /// One line for the settings row.
    var summary: String {
        guard enabled else { return "Off" }
        let parts = [
            headsUp > 0 ? "\(headsUp)s heads-up" : nil,
            restOver ? "Rest over" : nil,
            reminderInterval > 0 && reminderCount > 0 ? count(reminderCount, "reminder") : nil
        ].compactMap { $0 }
        return parts.isEmpty ? "No alerts chosen" : parts.joined(separator: " · ")
    }
}
