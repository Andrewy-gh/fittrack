import SwiftUI

@main
struct FitTrackApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppModel()
    @State private var toaster = Toaster()
    @AppStorage(Appearance.key) private var appearance = Appearance.system

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(toaster)
                .environment(AppRouter.shared)
                .tint(.brandText)
                .preferredColorScheme(appearance.scheme)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // The delegate must be set before launch ends, or iOS drops the action
        // that launched the app.
        AlertCenter.shared.activate()
        return true
    }
}

private struct RootView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Rectangle().fill(.page).ignoresSafeArea()
            if let training = app.training {
                MainView().environment(training).id(ObjectIdentifier(training))
            } else if app.isReady {
                WelcomePage()
            }
        }
        .overlay(alignment: .top) { ToastOverlay() }
        .task { await app.start() }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task { await WorkoutSession.shared.refresh() }
        }
    }
}

private struct MainView: View {
    @Environment(AppRouter.self) private var router
    @Environment(AppModel.self) private var app

    var body: some View {
        @Bindable var router = router
        ZStack(alignment: .bottom) {
            TabView(selection: $router.tab) {
                ForEach(AppTab.allCases) { tab in
                    NavigationStack(path: router.path(tab)) {
                        root(tab).navigationDestination(for: Route.self) { destination($0) }
                    }
                    .toolbar(.hidden, for: .tabBar)
                    .tag(tab)
                }
            }
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                BottomBar()
            }
            // The keyboard slides over the bar instead of pushing it up.
            .ignoresSafeArea(.keyboard, edges: .bottom)
        }
    }

    @ViewBuilder private func root(_ tab: AppTab) -> some View {
        switch tab {
        case .workouts: WorkoutsPage()
        case .exercises: ExercisesPage()
        case .analytics: AnalyticsPage()
        case .chat:
            if let account = app.account {
                ChatPage(store: account.chat)
            } else {
                SignInPrompt(
                    title: "AI Chat", text: "Sign in to ask about your training and get workout drafts you can save."
                )
            }
        case .account: AccountPage()
        }
    }

    @ViewBuilder private func destination(_ route: Route) -> some View {
        switch route {
        case .newWorkout: NewWorkoutPage()
        case .chooseExercise: ChooseExerciseRoute()
        case .draftExercise(let id): ExerciseTimerPage(id: id)
        case .workout(let id): WorkoutDetailPage(id: id)
        case .exercise(let id): ExerciseDetailPage(id: id)
        case .alerts: AlertSettingsPage()
        case .trainingProfile: if let account = app.account { TrainingProfilePage(api: account.api) }
        case .assistants: if let account = app.account { AssistantsPage(account: account) }
        }
    }
}

struct SignInPrompt: View {
    let title: String
    let text: String
    @Environment(AppModel.self) private var app

    var body: some View {
        Page {
            PageTitle(title)
            Text(text).caption()
            Button("Sign in") { app.leave() }.buttonStyle(.fit(.primary, large: true))
        }
    }
}

// MARK: Floating bar

private struct BottomBar: View {
    @Environment(AppRouter.self) private var router
    @Namespace private var selection

    var body: some View {
        VStack(spacing: 10) {
            if let draft = WorkoutSession.shared.draft, draft.hasContent, !router.isShowingWorkout {
                ResumeBar(draft: draft).transition(.move(edge: .bottom).combined(with: .opacity))
            }
            HStack(spacing: 2) {
                ForEach(AppTab.allCases) { tab in item(tab) }
            }
            .padding(5)
            .background(.ultraThinMaterial, in: Capsule())
            .overlay { Capsule().strokeBorder(.line) }
            .shadow(color: .black.opacity(0.18), radius: 14, y: 5)
            .scaleEffect(router.isBarCompact ? 0.84 : 1, anchor: .bottom)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 4)
        .animation(.snappy(duration: 0.25), value: router.isBarCompact)
        .animation(.snappy(duration: 0.25), value: router.isShowingWorkout)
        .background {
            GeometryReader { proxy in
                Color.clear
                    .onAppear { router.barHeight = proxy.size.height }
                    .onChange(of: proxy.size.height) { router.barHeight = $1 }
            }
        }
    }

    private func item(_ tab: AppTab) -> some View {
        let isSelected = router.tab == tab
        return Button {
            withAnimation(.snappy(duration: 0.25)) { router.select(tab) }
        } label: {
            VStack(spacing: 3) {
                Image(systemName: tab.icon).font(.system(size: 18, weight: .medium)).frame(height: 21)
                Text(tab.rawValue).font(.system(size: 10, weight: .medium)).lineLimit(1).minimumScaleFactor(0.8)
            }
            .foregroundStyle(isSelected ? .white : .faint)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background {
                if isSelected { Capsule().fill(.brand).matchedGeometryEffect(id: "selection", in: selection) }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

private struct ResumeBar: View {
    let draft: WorkoutDraft
    @Environment(AppRouter.self) private var router

    var body: some View {
        Button { router.openTimer() } label: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    Image(systemName: "clock").foregroundStyle(.brandText)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(draft.title).font(.subheadline.weight(.semibold)).foregroundStyle(.ink)
                        status.font(.caption).foregroundStyle(.faint)
                    }
                    Spacer(minLength: 0)
                    resume
                }
                VStack(alignment: .leading, spacing: 2) {
                    // Bound the floating bar so even a long focus leaves the page usable.
                    Text(draft.title).font(.caption.weight(.semibold)).foregroundStyle(.ink)
                        .multilineTextAlignment(.leading).lineLimit(2)
                    resume
                    status.font(.caption).foregroundStyle(.faint)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 6)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 54)
            .background(.popover, in: RoundedRectangle(cornerRadius: 16))
            .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(.brand.opacity(0.4)) }
            .shadow(color: .black.opacity(0.15), radius: 10, y: 4)
        }
        .buttonStyle(.row)
    }

    private var resume: some View {
        Text("Resume").font(.subheadline.weight(.semibold)).foregroundStyle(.brandText)
    }

    @ViewBuilder private var status: some View {
        if let clock = draft.clock, let rest = clock.rest, !clock.isPaused {
            TimelineView(.periodic(from: clock.date(rest.end), by: 1)) { context in
                let left = Double(rest.target) - (clock.elapsed(at: context.date) - rest.end)
                Text(left > 0 ? "Resting · \(clockText(left.rounded(.up))) left" : "Rest over")
                    .foregroundStyle(.rest).monospacedDigit()
            }
        } else {
            Text(draft.clock?.isPaused == true ? "Paused" : "In progress")
        }
    }
}
