import ActivityKit
import Combine
import UIKit
import UserNotifications

@MainActor
final class WorkoutSession: ObservableObject {
    static let shared = WorkoutSession()
    private static let key = "currentWorkout.v1"

    @Published private(set) var workout: Workout
    @Published private(set) var authorization: UNAuthorizationStatus = .notDetermined
    @Published private(set) var alertError: String?
    @Published private(set) var activityError: String?
    @Published private(set) var saveError: String?
    private var pending: Task<Void, Never>?

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.key),
           let restored = try? PropertyListDecoder().decode(Workout.self, from: data) {
            workout = restored
        } else {
            workout = Workout()
        }
    }

    func advance(token: String) async {
        var next = workout
        guard next.advance(token: token, at: .now) else { return }
        await commit(next)
    }

    func reset(plan: Plan) async {
        await commit(Workout(plan: plan))
    }

    private func commit(_ next: Workout) async {
        do {
            UserDefaults.standard.set(try PropertyListEncoder().encode(next), forKey: Self.key)
        } catch {
            saveError = "Couldn’t save the timer. Try again."
            return
        }
        saveError = nil
        workout = next
        await publish(replaceAlert: true)
    }

    func refresh() async {
        let center = UNUserNotificationCenter.current()
        authorization = await center.notificationSettings().authorizationStatus
        // Restore a missing future cue (e.g. after granting permission in Settings).
        // Never withdraw an existing cue just because the app returned to the foreground.
        let requests = await center.pendingNotificationRequests()
        let needsAlert: Bool
        if case .resting(_, let deadline) = workout.phase {
            needsAlert = authorization == .authorized && deadline > .now
                && !requests.contains { $0.identifier == workout.token }
        } else {
            needsAlert = false
        }
        await publish(replaceAlert: needsAlert)
    }

    func enableAlerts() async {
        do {
            _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            await refresh()
        } catch {
            alertError = "Couldn’t request rest alerts. Check Notifications in Settings."
        }
    }

    // A foreground refresh can overlap a background tap. Serialize system writes,
    // not transitions: a new tap always records its own time before awaiting iOS.
    private func publish(replaceAlert: Bool) async {
        let prior = pending
        let snapshot = workout
        let task = Task {
            await prior?.value
            if replaceAlert {
                await updateAlert(for: snapshot)
            }
            await updateActivity(for: snapshot)
        }
        pending = task
        await task.value
    }

    private func updateAlert(for snapshot: Workout) async {
        let center = UNUserNotificationCenter.current()
        alertError = nil
        guard case let .resting(_, deadline) = snapshot.phase else {
            // Starting early, resetting or finishing clears this prototype's only alert.
            center.removeAllPendingNotificationRequests()
            center.removeAllDeliveredNotifications()
            return
        }
        authorization = await center.notificationSettings().authorizationStatus
        guard authorization == .authorized || authorization == .provisional else { return }
        do {
            try await RestAlerts.schedule(snapshot, deadline: deadline)
        } catch {
            alertError = "Couldn’t schedule this rest alert. Watch the countdown."
        }
    }

    private func updateActivity(for snapshot: Workout) async {
        typealias Live = Activity<SetActivity>
        activityError = nil
        let started: Date
        let deadline: Date?
        switch snapshot.phase {
        case .ready, .complete:
            for activity in Live.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            return
        case .working(let date):
            started = date
            deadline = nil
        case .resting(let date, let end):
            started = date
            deadline = end
        }

        let state = SetActivity.ContentState(
            setNumber: snapshot.setNumber, started: started, restDeadline: deadline, token: snapshot.token
        )
        let content = ActivityContent(state: state, staleDate: nil)
        if let activity = Live.activities.first {
            if activity.content.state != state {
                await activity.update(content)
            }
            return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            activityError = "Allow Live Activities for FitTrack in Settings to see the Lock Screen timer."
            return
        }
        guard UIApplication.shared.applicationState == .active else { return }
        let plan = snapshot.plan
        do {
            _ = try Live.request(
                attributes: SetActivity(
                    exercise: plan.exercise, prescription: plan.prescription, setCount: plan.sets
                ),
                content: content, pushType: nil
            )
        } catch {
            activityError = "Lock Screen timer unavailable. \(error.localizedDescription)"
        }
    }
}
