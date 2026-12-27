import AVFoundation
import Observation
import UIKit
import UserNotifications

/// Turns the timer's alert plan into system notifications, and their buttons
/// back into timer steps.
@MainActor @Observable
final class AlertCenter: NSObject {
    static let shared = AlertCenter()

    private(set) var settings: AlertSettings
    private(set) var authorization: UNAuthorizationStatus = .notDetermined
    /// Sound can be off for FitTrack in iOS Settings while alerts still appear.
    private(set) var systemAllowsSound = true
    private(set) var supportsTimeSensitive = false
    private(set) var problem: String?

    @ObservationIgnored private var player: AVAudioPlayer?
    @ObservationIgnored private var feedback: Task<Void, Never>?
    private var center: UNUserNotificationCenter { .current() }

    private nonisolated static let settingsKey = "alertSettings.v1"
    private nonisolated static let start = "START_SET"
    private nonisolated static let extend = "EXTEND_REST"
    private nonisolated static let previewID = "preview"

    private override init() {
        settings = UserDefaults.standard.data(forKey: Self.settingsKey)
            .flatMap { try? JSONDecoder().decode(AlertSettings.self, from: $0) } ?? AlertSettings()
        super.init()
    }

    /// Runs at every launch, including background launches from a Lock Screen button.
    func activate() {
        center.delegate = self
        registerActions()
        Task { await refreshAuthorization() }
    }

    func update(_ change: (inout AlertSettings) -> Void) {
        var next = settings
        change(&next)
        guard next != settings else { return }
        settings = next
        UserDefaults.standard.set(try? JSONEncoder().encode(next), forKey: Self.settingsKey)
        registerActions()
        WorkoutSession.shared.alertSettingsChanged()
    }

    var isDenied: Bool { authorization == .denied }
    var needsPermission: Bool { settings.enabled && authorization == .notDetermined }
    var isActive: Bool { settings.enabled && authorization != .denied && authorization != .notDetermined }

    func refreshAuthorization() async {
        let current = await center.notificationSettings()
        authorization = current.authorizationStatus
        systemAllowsSound = current.soundSetting != .disabled
        supportsTimeSensitive = current.timeSensitiveSetting != .notSupported
    }

    /// Asks once, when alerts are first useful. iOS remembers the answer.
    func requestPermission() async {
        do {
            _ = try await center.requestAuthorization(options: [.alert, .sound])
            problem = nil
        } catch {
            problem = "Couldn’t request alerts. Check Notifications in Settings."
        }
        await refreshAuthorization()
        WorkoutSession.shared.alertSettingsChanged()
    }

    // MARK: Scheduling

    /// Replaces whatever was scheduled with the draft's current plan.
    func schedule(_ draft: WorkoutDraft?) async {
        let plan = settings.alerts(for: draft, after: .now)
        scheduleFeedback(plan)
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0 != Self.previewID }
        let wanted = Set(plan.map(\.id))
        center.removePendingNotificationRequests(withIdentifiers: pending.filter { !wanted.contains($0) })

        // A delivered Start action can expire without the step token changing.
        let shown = await center.deliveredNotifications()
        let expired = draft?.exceedsTimeLimit(at: .now) == true
        center.removeDeliveredNotifications(withIdentifiers: shown.compactMap { notification in
            let request = notification.request
            guard let token = draft?.clock?.token, request.identifier.hasPrefix(token) else {
                return request.identifier
            }
            if request.identifier == token + "-limit" { return expired ? nil : request.identifier }
            return expired && request.content.categoryIdentifier == category(canStart: true)
                ? request.identifier : nil
        })

        await refreshAuthorization()
        guard authorization == .authorized || authorization == .provisional else { return }
        problem = nil
        for alert in plan {
            let content = content(title: alert.title, body: alert.body)
            content.userInfo = ["token": alert.token]
            if alert.kind != .carryTarget { content.categoryIdentifier = category(canStart: alert.canStart) }
            // Reminders matter less than the alert they repeat.
            content.relevanceScore = alert.kind == .restOver ? 1 : 0.5
            let delay = alert.date.timeIntervalSinceNow
            guard delay > 0 else { continue }
            do {
                try await center.add(UNNotificationRequest(
                    identifier: alert.id, content: content,
                    trigger: UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
                ))
            } catch {
                problem = "Couldn’t schedule a rest alert. Watch the countdown."
            }
        }
    }

    /// A background action cannot open the app. Tapping this notice opens the timer.
    func showTimeLimit(token: String) async {
        let notice = UNMutableNotificationContent()
        notice.title = "Workout exceeds seven days"
        notice.body = "Open FitTrack, pause the workout and edit the time before starting a set."
        notice.userInfo = ["token": token]
        try? await center.add(UNNotificationRequest(identifier: token + "-limit", content: notice, trigger: nil))
    }

    private func content(title: String, body: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.threadIdentifier = "timer"
        content.sound = switch settings.sound {
        case .silent: nil
        case .system: .default
        default: settings.sound.file.map { UNNotificationSound(named: .init($0)) }
        }
        // iOS treats this as a normal alert unless the app has the capability.
        if settings.timeSensitive { content.interruptionLevel = .timeSensitive }
        return content
    }

    private func category(canStart: Bool) -> String { canStart ? "REST_READY" : "REST" }

    private func registerActions() {
        let start = UNNotificationAction(
            identifier: Self.start, title: "Start set", options: [],
            icon: UNNotificationActionIcon(systemImageName: "play.fill")
        )
        let extend = UNNotificationAction(
            identifier: Self.extend, title: "Rest \(settings.extraRest)s more", options: [],
            icon: UNNotificationActionIcon(systemImageName: "plus")
        )
        center.setNotificationCategories([
            UNNotificationCategory(identifier: category(canStart: true), actions: [start, extend], intentIdentifiers: []),
            UNNotificationCategory(identifier: category(canStart: false), actions: [extend], intentIdentifiers: [])
        ])
    }

    // MARK: Trying it out

    /// Sends a real alert, so the sound, banner and iOS settings are all exercised.
    func sendTest(after delay: TimeInterval = 5) async {
        if authorization == .notDetermined { await requestPermission() }
        guard !isDenied else { return }
        let detail = settings.showsDetails ? "Next: Bench Press · Set 3 of 4 · 185 lb × 8 reps" : "Time for your next set."
        do {
            try await center.add(UNNotificationRequest(
                identifier: Self.previewID, content: content(title: "Rest over", body: detail),
                trigger: UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
            ))
        } catch {
            problem = "Couldn’t send a test alert."
        }
    }

    func play(_ sound: AlertSettings.Sound) {
        guard let file = sound.file, let url = Bundle.main.url(forResource: file, withExtension: nil) else {
            if sound == .system { AudioServicesPlayAlertSound(1007) }
            return
        }
        // Play over the lifter's music rather than stopping it.
        try? AVAudioSession.sharedInstance().setCategory(.ambient, options: .mixWithOthers)
        player = try? AVAudioPlayer(contentsOf: url)
        player?.play()
    }

    // MARK: While the app is open

    /// iOS never vibrates for alerts in an open app, so FitTrack does it.
    private func scheduleFeedback(_ plan: [TimerAlert]) {
        feedback?.cancel()
        guard settings.haptics, !plan.isEmpty else { return }
        feedback = Task {
            for alert in plan.sorted(by: { $0.date < $1.date }) {
                try? await Task.sleep(for: .seconds(alert.date.timeIntervalSinceNow))
                if Task.isCancelled { return }
                guard UIApplication.shared.applicationState == .active, alert.date.timeIntervalSinceNow > -2 else { continue }
                if alert.kind == .headsUp {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                } else {
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                }
            }
        }
    }
}

extension AlertCenter: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard let token = response.notification.request.content.userInfo["token"] as? String else { return }
        switch response.actionIdentifier {
        case Self.start:
            await WorkoutSession.shared.advance(token: token)
        case Self.extend:
            let seconds = await settings.extraRest
            await WorkoutSession.shared.adjustRest(by: seconds, token: token)
        case UNNotificationDefaultActionIdentifier:
            // Tapping the alert only opens the timer. It never starts a set.
            await AppRouter.shared.openTimer()
        default:
            break
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        let id = notification.request.identifier
        let token = notification.request.content.userInfo["token"] as? String
        let current = await WorkoutSession.shared.draft?.clock?.token
        guard id == Self.previewID || (token != nil && token == current) else { return [] }
        return await settings.bannerInApp ? [.banner, .sound] : [.sound]
    }
}
