import UIKit
import UserNotifications

final class RestAlerts: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    nonisolated static let category = "FITTRACK_REST"
    nonisolated static let start = "START_SET"

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let action = UNNotificationAction(
            identifier: Self.start, title: "Start Set", options: [],
            icon: UNNotificationActionIcon(systemImageName: "play.fill")
        )
        center.setNotificationCategories([
            UNNotificationCategory(
                identifier: Self.category, actions: [action], intentIdentifiers: [], options: []
            )
        ])
        return true
    }

    // Tapping the banner itself opens the app. Only the explicit action starts a set.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard response.actionIdentifier == Self.start,
              response.notification.request.content.categoryIdentifier == Self.category else { return }
        let token = response.notification.request.identifier
        await WorkoutSession.shared.advance(token: token)
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        let token = notification.request.identifier
        guard await WorkoutSession.shared.workout.token == token else { return [] }
        return [.banner, .sound]
    }

    static func schedule(_ workout: Workout, deadline: Date) async throws {
        let content = UNMutableNotificationContent()
        content.title = "Rest over"
        content.body = "\(workout.plan.exercise) · Set \(workout.setNumber) of \(workout.plan.sets)"
        content.sound = .default
        content.categoryIdentifier = category

        let remaining = deadline.timeIntervalSinceNow
        guard remaining > 0 else { return }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: remaining, repeats: false)
        try await UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: workout.token, content: content, trigger: trigger)
        )
    }
}
