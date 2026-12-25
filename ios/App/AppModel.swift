import Observation
import SwiftUI

/// Who is using the app, and the data that belongs to them.
@MainActor @Observable
final class AppModel {
    /// Everything that needs a FitTrack account.
    struct Account {
        let user: StackAuth.User
        let api: APIClient
        let chat: ChatStore
        let assistantDrafts: Resource<[AssistantDraft]>
        let catalog: Resource<[CatalogEntry]>
    }

    private(set) var account: Account?
    /// Nil until the lifter signs in or tries the demo.
    private(set) var training: TrainingStore?
    private(set) var isReady = false
    var notice: String?

    @ObservationIgnored let auth = StackAuth()
    private static let guestKey = "isGuest"

    func start() async {
        guard !isReady else { return }
        if let user = await auth.user {
            enter(user)
        } else if UserDefaults.standard.bool(forKey: Self.guestKey) || ProcessInfo.processInfo.arguments.contains("-demo") {
            tryDemo()
        } else {
            WorkoutSession.shared.open(owner: nil)
        }
        isReady = true
    }

    func enter(_ user: StackAuth.User) {
        UserDefaults.standard.set(false, forKey: Self.guestKey)
        notice = nil
        let api = APIClient(auth: auth, userID: user.id) { [weak self] in await self?.sessionExpired() }
        account = Account(
            user: user, api: api, chat: ChatStore(api: api),
            assistantDrafts: Resource(or: "Couldn’t load assistant drafts.") { try await api.get("assistant-drafts") },
            catalog: Resource(or: "Could not load the catalog.") { try await api.get("exercise-catalog") }
        )
        training = TrainingStore(backend: RemoteBackend(api: api), isGuest: false)
        WorkoutSession.shared.open(owner: user.id)
    }

    func tryDemo() {
        UserDefaults.standard.set(true, forKey: Self.guestKey)
        account = nil
        training = TrainingStore(backend: GuestBackend(), isGuest: true)
        WorkoutSession.shared.open(owner: "guest")
    }

    func signOut() async {
        leave()
        await auth.signOut()
    }

    /// Returns to the welcome screen. Unsaved workouts stay on this iPhone for
    /// the account that made them.
    func leave() {
        UserDefaults.standard.set(false, forKey: Self.guestKey)
        account = nil
        training = nil
        AppRouter.shared.reset()
        WorkoutSession.shared.open(owner: nil)
    }

    private func sessionExpired() async {
        guard account != nil else { return }
        await signOut()
        notice = "Your session has expired. Sign in again. Your workout in progress is still on this iPhone."
    }
}

enum AppTab: String, CaseIterable, Identifiable {
    case workouts = "Workouts", exercises = "Exercises", analytics = "Analytics", chat = "AI Chat", account = "Account"

    var id: Self { self }
    var icon: String {
        switch self {
        case .workouts: "dumbbell"
        case .exercises: "figure.strengthtraining.traditional"
        case .analytics: "chart.bar"
        case .chat: "sparkles"
        case .account: "person.crop.circle"
        }
    }
}

enum Route: Hashable {
    case newWorkout, chooseExercise
    case draftExercise(UUID)
    case workout(Int), exercise(Int)
    case alerts, trainingProfile, assistants
}

@MainActor @Observable
final class AppRouter {
    static let shared = AppRouter()

    var tab = AppTab.workouts
    var paths: [AppTab: [Route]] = [:]
    var isBarCompact = false
    var barHeight: CGFloat = 80

    func path(_ tab: AppTab) -> Binding<[Route]> {
        Binding { self.paths[tab] ?? [] } set: { self.paths[tab] = $0 }
    }

    func push(_ route: Route) { paths[tab, default: []].append(route) }

    func select(_ next: AppTab) {
        // Tapping the current tab goes back to its first screen, as iOS tabs do.
        if tab == next { paths[next] = [] } else { tab = next }
        isBarCompact = false
    }

    /// Shows a screen inside Workouts, wherever the lifter was.
    func show(_ routes: Route...) {
        paths[.workouts] = routes
        tab = .workouts
    }

    /// The running set or rest, from a notification or the resume bar.
    func openTimer() {
        guard let draft = WorkoutSession.shared.draft else { return }
        let id = draft.clock?.active?.exercise ?? draft.current ?? draft.clock?.rest?.exercise
        if let exercise = draft.exercise(id) {
            show(.newWorkout, .draftExercise(exercise.id))
        } else {
            show(.newWorkout)
        }
    }

    var isShowingWorkout: Bool { tab == .workouts && paths[.workouts]?.first == .newWorkout }

    func reset() {
        paths = [:]
        tab = .workouts
    }
}
