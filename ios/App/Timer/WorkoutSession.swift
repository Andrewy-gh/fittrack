import ActivityKit
import Observation
import UIKit

/// The one workout in progress on this device. Every change, whether from a
/// screen, the Lock Screen or an alert, is saved before iOS is told about it.
@MainActor @Observable
final class WorkoutSession {
    static let shared = WorkoutSession()

    private(set) var draft: WorkoutDraft?
    private(set) var isSaving = false
    private(set) var storageError: String?
    /// Why the Lock Screen timer isn't showing, if it isn't.
    private(set) var activityProblem: String?

    @ObservationIgnored private var publishing: Task<Void, Never>?
    @ObservationIgnored private let encoder = JSONEncoder()
    /// The account whose workout is loaded. Remembered so a Lock Screen button
    /// can act before the app has finished signing in.
    private var owner: String?
    private static let ownerKey = "workoutOwner"

    private init() {
        owner = UserDefaults.standard.string(forKey: Self.ownerKey)
        draft = load()
    }

    /// Switches to another account's workout. Drafts never cross accounts.
    func open(owner next: String?) {
        guard next != owner else { return publish() }
        owner = next
        UserDefaults.standard.set(next, forKey: Self.ownerKey)
        draft = load()
        storageError = nil
        publish()
    }

    private var file: URL? {
        owner.map { URL.applicationSupportDirectory.appending(path: "workout-\($0).json") }
    }

    private func load() -> WorkoutDraft? {
        file.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(WorkoutDraft.self, from: $0) }
    }

    // MARK: Changing the draft

    /// Starts a workout, or replaces the current one once the lifter has agreed to that.
    func begin(_ next: WorkoutDraft) { commit(next) }

    func discard() { commit(nil) }

    func edit(_ change: (inout WorkoutDraft) -> Void) {
        guard !isSaving, var next = draft else { return }
        change(&next)
        guard next != draft else { return }
        commit(next)
    }

    /// Starts the coming set, or finishes the current one.
    func advance(token: String) async {
        guard let current = draft, current.clock?.token == token else { return }
        // An alert or Live Activity can outlive the window in which it offered Start.
        if current.clock?.active == nil && current.exceedsTimeLimit(at: .now) {
            await refresh()
            guard draft?.clock?.token == token, draft?.exceedsTimeLimit(at: .now) == true else { return }
            AppRouter.shared.openTimer()
            if UIApplication.shared.applicationState != .active && AlertCenter.shared.settings.enabled {
                await AlertCenter.shared.showTimeLimit(token: token)
            }
            return
        }
        edit { draft in
            if draft.clock?.active != nil {
                draft.finish(at: .now)
            } else if let next = draft.upcoming {
                draft.start(
                    next, restTarget: draft.restTarget(for: next.exercise, default: Self.defaultRest), at: .now
                )
            }
        }
        // iOS may suspend the app as soon as a Lock Screen action returns.
        await publishing?.value
    }

    func adjustRest(by seconds: Int, token: String) async {
        guard draft?.clock?.token == token else { return }
        edit { $0.adjustRest(by: seconds, at: .now) }
        await publishing?.value
    }

    static var defaultRest: Int { AlertCenter.shared.settings.defaultRest }

    /// Sends the workout, then clears it unless it changed while saving.
    func save(using send: (WorkoutRequest, WorkoutDraft) async throws -> Void) async throws {
        guard var submitted = draft, !isSaving else { return }
        let now = Date.now
        if let message = submitted.saveError(at: now) { throw APIError(status: 0, message: message) }
        // Persist the exact duration before sending, even if the app quits mid-request.
        submitted.pauseForSave(at: now)
        if submitted != draft {
            commit(submitted)
            guard submitted == draft else {
                throw APIError(status: 0, message: storageError ?? "Couldn’t store the draft.")
            }
        }
        isSaving = true
        defer { isSaving = false }
        try await send(submitted.request(at: now), submitted)
        if draft == submitted { commit(nil) }
    }

    private func commit(_ next: WorkoutDraft?) {
        guard let file else { return }
        do {
            if let next {
                try FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
                // Readable while locked, for buttons on the Lock Screen.
                try encoder.encode(next).write(
                    to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
                )
            } else if FileManager.default.fileExists(atPath: file.path) {
                try FileManager.default.removeItem(at: file)
            }
        } catch {
            storageError = "Couldn’t store this workout on your iPhone. Free up some space and try again."
            return
        }
        storageError = nil
        let timerChanged = SystemState(draft) != SystemState(next)
        let isTyping = draft?.clock?.token == next?.clock?.token && draft?.clock?.phase == next?.clock?.phase
        draft = next
        if timerChanged { publish(debounced: isTyping) }
    }

    // MARK: Telling iOS

    /// The parts of a draft that alerts and the Live Activity show. Typing a note
    /// changes neither, so it never reaches the system.
    private struct SystemState: Equatable {
        let clock: WorkoutClock?
        let upcoming: WorkoutDraft.Upcoming?

        init(_ draft: WorkoutDraft?) {
            clock = draft?.clock
            upcoming = draft?.clock == nil ? nil : draft?.upcoming
        }
    }

    func alertSettingsChanged() { publish() }

    /// Picks up permission changes and restores anything iOS dropped.
    func refresh() async {
        publish()
        await publishing?.value
    }

    /// System writes run one at a time and always describe the newest draft, so a
    /// Lock Screen tap can't be overwritten by an older update still in flight.
    private func publish(debounced: Bool = false) {
        let previous = publishing
        publishing = Task {
            await previous?.value
            if debounced { try? await Task.sleep(for: .milliseconds(150)) }
            await AlertCenter.shared.schedule(draft)
            await updateActivity(draft)
        }
    }

    private func updateActivity(_ draft: WorkoutDraft?) async {
        let running = Activity<SetActivity>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
        guard let draft, let clock = draft.clock, let content = Self.content(draft, clock) else {
            for activity in Activity<SetActivity>.activities { await activity.end(nil, dismissalPolicy: .immediate) }
            activityProblem = nil
            return
        }
        if let activity = running.first {
            // Another copy can only be left over from an interrupted launch.
            for extra in running.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
            if activity.content.state != content.state || activity.content.staleDate != content.staleDate {
                await activity.update(content)
            }
            activityProblem = nil
            return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            activityProblem = "Allow Live Activities for FitTrack in Settings to see the timer on your Lock Screen."
            return
        }
        // iOS only lets an app in front of the lifter create one.
        guard UIApplication.shared.applicationState != .background else { return }
        do {
            _ = try Activity.request(
                attributes: SetActivity(workoutStarted: clock.origin), content: content, pushType: nil
            )
            activityProblem = nil
        } catch {
            activityProblem = "The Lock Screen timer isn’t available right now."
        }
    }

    private static func content(
        _ draft: WorkoutDraft, _ clock: WorkoutClock
    ) -> ActivityContent<SetActivity.ContentState>? {
        let phase: SetActivity.ContentState.Phase
        var set = draft.upcoming
        var staleDate: Date?
        switch clock.phase {
        case .ready:
            return nil
        case .active(let active):
            set = draft.upcoming(for: active.exercise)
            let target = active.effort.kind == .carry ? active.effort.carryTarget : nil
            phase = clock.isPaused
                ? .paused(resting: false)
                : .working(since: clock.date(active.start), target: target.map { clock.date(active.start + Double($0)) })
        case .rest(let rest):
            let target = clock.date(rest.end + Double(rest.target))
            phase = clock.isPaused ? .paused(resting: true) : .resting(since: clock.date(rest.end), target: target)
            if !clock.isPaused { staleDate = target }
        }
        guard let set else { return nil }
        return ActivityContent(
            state: .init(
                phase: phase, exercise: set.name, set: set.label, effort: set.effort.summary, noun: set.effort.noun,
                canStart: draft.canStart(at: .now) && set.effort.isComplete, token: clock.token, step: 15
            ),
            staleDate: staleDate
        )
    }
}
