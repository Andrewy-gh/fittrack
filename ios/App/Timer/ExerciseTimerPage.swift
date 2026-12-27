import SwiftUI

/// One exercise in the workout being logged: its sets, the rest between them and
/// the button for whatever comes next.
struct ExerciseTimerPage: View {
    let id: UUID
    @Environment(TrainingStore.self) private var store
    @Environment(AppRouter.self) private var router
    private let session = WorkoutSession.shared

    var body: some View {
        Page {
            if let draft = session.draft, let exercise = draft.exercise(id) {
                PageTitle(exercise.name)
                if let goal = store.target(for: store.exerciseID(named: exercise.name))?.summary {
                    Label("Goal: \(goal)", systemImage: "target").font(.subheadline).foregroundStyle(.faint).card(12)
                }
                // Refresh the controls if the clock crosses the limit while this page stays open.
                let now = Date.now
                let deadline = draft.clock?.date(Double(maximumSeconds) + 0.01) ?? now
                TimelineView(.explicit(deadline > now ? [now, deadline] : [now])) { context in
                    TimerRail(draft: draft, exercise: exercise, now: context.date)
                }
                if let known = store.exerciseID(named: exercise.name) { RecentSets(id: known) }
            } else {
                Placeholder(text: "This exercise is no longer in your workout.", action: "Back to workout") {
                    router.show(.newWorkout)
                }
            }
        }
        // On the whole page, so what follows the sets moves with them.
        .animation(.snappy(duration: 0.25), value: session.draft?.clock?.token)
        .onAppear { session.edit { $0.current = id } }
        .onDisappear(perform: removeIfUnused)
        .task(id: store.revision) { await store.exercises.load() }
        .task(id: store.revision) { await store.targets.load() }
    }

    /// Backing out of an exercise without logging anything leaves no empty card.
    private func removeIfUnused() {
        guard router.paths[.workouts]?.contains(.draftExercise(id)) != true, let draft = session.draft,
              draft.exercise(id)?.sets.isEmpty == true, draft.clock?.active?.exercise != id else { return }
        session.edit { $0.removeExercise(id) }
    }
}

private struct TimerRail: View {
    let draft: WorkoutDraft
    let exercise: WorkoutExercise
    let now: Date
    @AppStorage("carryLeadIn") private var usesLeadIn = true
    @State private var editor: Editor?
    private let session = WorkoutSession.shared
    private let alerts = AlertCenter.shared
    @Environment(AppRouter.self) private var router

    private enum Editor: Identifiable {
        case next(WorkoutDraft.Upcoming)
        case logged(Int)

        var id: String {
            switch self {
            case .next(let set): "next-\(set.index)"
            case .logged(let index): "set-\(index)"
            }
        }
    }

    private var active: WorkoutClock.Active? {
        draft.clock?.active.flatMap { $0.exercise == exercise.id ? $0 : nil }
    }
    private var rest: WorkoutClock.Rest? {
        draft.clock?.rest.flatMap { $0.exercise == exercise.id ? $0 : nil }
    }

    var body: some View {
        let next = draft.upcoming(for: exercise.id)
        VStack(alignment: .leading, spacing: 14) {
            header
            if draft.exceedsTimeLimit(at: now) {
                ErrorText("""
                    This workout has been open for over seven days. Cancel any active set, \
                    then pause and edit the time on the workout screen.
                    """)
            }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(exercise.sets.enumerated()), id: \.offset) { index, set in
                    if index == next?.index {
                        nextRow(next)
                    } else {
                        loggedRow(index, set)
                    }
                    if let rest, rest.index == index, let clock = draft.clock { RestPanel(clock: clock, rest: rest, after: nil) }
                }
                // Rest taken after another exercise still counts down here.
                if rest == nil, let clock = draft.clock, let elsewhere = clock.rest {
                    RestPanel(clock: clock, rest: elsewhere, after: draft.exercise(elsewhere.exercise)?.name)
                }
                if let next, next.index >= exercise.sets.count { nextRow(next) }
            }
            footer
        }
        .foregroundStyle(.ink)
        .sensoryFeedback(.impact(weight: .medium), trigger: draft.clock?.token)
        .sheet(item: $editor) { editor in sheet(editor) }
    }

    private var header: some View {
        AdaptiveRow(spacing: 10) {
            Text("Today's Sets").font(.headline).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            AdaptiveRow(spacing: 10) {
                Button { router.push(.alerts) } label: {
                    Image(systemName: alerts.isActive ? "bell" : "bell.slash")
                        .foregroundStyle(alerts.isActive ? .ink : .faint)
                        .frame(width: 40, height: 40).contentShape(.rect)
                }
                .accessibilityLabel("Timer alerts, \(alerts.isActive ? "on" : "off")")
                if let clock = draft.clock {
                    HStack(spacing: 6) {
                        Image(systemName: "clock")
                        ElapsedText(clock: clock)
                    }
                    .font(.subheadline)
                    PauseButton(clock: clock)
                }
            }
        }
    }

    // MARK: Rows

    private func loggedRow(_ index: Int, _ set: WorkoutSet) -> some View {
        let effort = Effort(set)
        let isPending = set.timing == nil
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            RailDot(style: isPending ? .open : .done)
            AdaptiveRow(spacing: 6) {
                Text("Set \(index + 1)").foregroundStyle(.faint).monospacedDigit()
                Button { editor = .logged(index) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        AdaptiveRow(spacing: 6) {
                            Text(effort.summary)
                            if set.setType == .warmup { Text("Warmup").font(.caption).foregroundStyle(.faint) }
                        }
                        if let timing = set.timing {
                            Text("\(clockText(Double(timing.seconds))) work").font(.subheadline).foregroundStyle(.faint)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
                }
                .buttonStyle(.row)
                .disabled(draft.clock?.active != nil)
                .accessibilityHint("Edits this set")
                if isPending {
                    Button { startTimer(plannedSet(index, effort)) } label: { Image(systemName: "timer") }
                        .buttonStyle(.fit(.ghost))
                        .disabled(!canStart)
                        .accessibilityLabel("Time set \(index + 1)")
                } else if let rest = set.timing?.restSeconds {
                    Text("\(clockText(Double(rest))) rest").foregroundStyle(.faint).monospacedDigit()
                }
            }
        }
        .padding(.vertical, 9)
        .background(alignment: .leading) { RailLine() }
    }

    @ViewBuilder private func nextRow(_ next: WorkoutDraft.Upcoming?) -> some View {
        if let next {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    RailDot(style: .next)
                    AdaptiveRow(spacing: 8) {
                        Text(active != nil ? "\(next.index + 1)" : isExtra(next) ? "Extra set" : "Next set")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(.brandText).fixedSize()
                        Button { editor = .next(next) } label: {
                            HStack(spacing: 6) {
                                Text(next.effort.summary).multilineTextAlignment(.leading)
                                Image(systemName: "pencil").font(.caption).foregroundStyle(.faint)
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.row)
                        .accessibilityHint("Edits this set")
                        Spacer(minLength: 0)
                        workTime
                    }
                }
                actions(next).padding(.leading, 22)
            }
            .padding(.vertical, 10)
        }
    }

    /// A planned workout that has run out of sets is going past its plan.
    private func isExtra(_ next: WorkoutDraft.Upcoming) -> Bool { !next.isPlanned && draft.isGenerated && next.index > 0 }

    @ViewBuilder private var workTime: some View {
        Group {
            if let active, let clock = draft.clock {
                TimelineView(.periodic(from: clock.date(active.start), by: clock.isPaused ? 3_600 : 1)) { context in
                    let worked = clock.elapsed(at: context.date) - active.start
                    Text(worked < 0 ? "−\(clockText((-worked).rounded(.up)))" : clockText(worked))
                }
            } else {
                Text("0:00")
            }
        }
        .font(.title2.weight(.semibold)).monospacedDigit().foregroundStyle(.brandText)
    }

    @ViewBuilder private func actions(_ next: WorkoutDraft.Upcoming) -> some View {
        if let active, let clock = draft.clock {
            TimelineView(.periodic(from: clock.date(active.start), by: clock.isPaused ? 3_600 : 1)) { context in
                let worked = clock.elapsed(at: context.date) - active.start
                VStack(alignment: .leading, spacing: 10) {
                    if let target = active.effort.kind == .carry ? active.effort.carryTarget : nil {
                        Text(worked >= Double(target) ? "Target reached" : "\(clockText(Double(target))) target")
                            .font(.subheadline).foregroundStyle(worked >= Double(target) ? .rest : .faint)
                    }
                    AdaptiveRow {
                        if worked >= 0 {
                            Button { session.edit { $0.finish(at: .now) } } label: {
                                Label("Finish \(next.effort.noun)", systemImage: "stop")
                            }
                            .buttonStyle(.fit(.secondary, large: true))
                            .disabled(clock.isPaused)
                        }
                        Button(worked < 0 ? "Cancel countdown" : "Cancel \(next.effort.noun)") {
                            session.edit { $0.cancelSet() }
                        }
                        .buttonStyle(.fit(.ghost))
                        .foregroundStyle(.faint)
                    }
                }
            }
        } else if let other = draft.clock?.active {
            Text("Finish or cancel your set in \(draft.exercise(other.exercise)?.name ?? "another exercise") first.").caption()
        } else {
            VStack(alignment: .leading, spacing: 10) {
                Button {
                    if next.effort.isComplete { startTimer(next) } else { editor = .next(next) }
                } label: {
                    Label("Start \(next.effort.noun)", systemImage: "play")
                }
                .buttonStyle(.fit(.primary, large: true))
                .disabled(!canStart)
                if draft.clock?.isPaused == true && !draft.exceedsTimeLimit(at: now) {
                    Text("Resume the workout to start a set.").caption()
                }
                if next.effort.kind == .carry {
                    Button("5s lead-in \(usesLeadIn ? "on" : "off")") { usesLeadIn.toggle() }
                        .font(.subheadline).foregroundStyle(.faint)
                }
            }
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 12) {
            Divider().overlay(.line)
            AdaptiveRow {
                Text("\(count(exercise.sets.count, "set")) · \(clockText(Double(exercise.workSeconds))) work").monospacedDigit()
                Spacer(minLength: 0)
                let target = draft.restTarget(for: exercise.id, default: alerts.settings.defaultRest)
                Menu {
                    Picker("Rest target", selection: Binding { target } set: { seconds in
                        session.edit { $0.setRestTarget(seconds, for: exercise.id) }
                    }) {
                        ForEach(restChoices(including: target), id: \.self) { Text(clockText(Double($0))).tag($0) }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text("Rest target \(clockText(Double(target)))").monospacedDigit()
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                    }
                }
                .foregroundStyle(.faint)
            }
            .font(.subheadline)
            .foregroundStyle(.faint)
        }
    }

    // MARK: Actions

    private var canStart: Bool { draft.canStart(at: now) }

    private func plannedSet(_ index: Int, _ effort: Effort) -> WorkoutDraft.Upcoming {
        .init(
            exercise: exercise.id, name: exercise.name, index: index, isPlanned: true,
            setCount: exercise.sets.count, effort: effort
        )
    }

    private func startTimer(_ set: WorkoutDraft.Upcoming) {
        // The first set is when alerts become useful, so it is when iOS asks.
        if alerts.needsPermission { Task { await alerts.requestPermission() } }
        session.edit {
            $0.start(
                set, restTarget: $0.restTarget(for: set.exercise, default: alerts.settings.defaultRest),
                leadIn: usesLeadIn ? 5 : 0, at: .now
            )
        }
    }

    @ViewBuilder private func sheet(_ editor: Editor) -> some View {
        switch editor {
        case .next(let set):
            let isActive = active != nil
            EffortEditor(
                title: isActive ? "Edit set \(set.index + 1)" : "Next set",
                detail: isActive ? "Change this set while its timer runs." : "Choose what to track. The timer records the work.",
                effort: set.effort, action: isActive ? "Update set" : canStart ? "Start timer" : "Update set"
            ) { effort, _ in
                if isActive || !draft.canStart(at: .now) {
                    session.edit { update(&$0, set, effort) }
                } else {
                    var next = set
                    next.effort = effort
                    startTimer(next)
                }
            }
        case .logged(let index):
            if exercise.sets.indices.contains(index) {
                let set = exercise.sets[index]
                EffortEditor(
                    title: set.timing == nil ? "Edit Set" : "Edit timed set",
                    detail: set.timing == nil ? "Enter the weight and reps for this set." : "Adjust the result without restarting the timer.",
                    effort: Effort(set), seconds: set.timing?.seconds,
                    action: "Update set", locksKind: set.timing == nil,
                    onRemove: { session.edit { $0.removeSet(index, from: exercise.id) } }
                ) { effort, seconds in
                    session.edit { draft in
                        guard let position = draft.exercises.firstIndex(where: { $0.id == exercise.id }),
                              draft.exercises[position].sets.indices.contains(index) else { return }
                        draft.exercises[position].sets[index] = set.replacing(effort, seconds: seconds)
                    }
                }
            }
        }
    }

    private func update(_ draft: inout WorkoutDraft, _ set: WorkoutDraft.Upcoming, _ effort: Effort) {
        if active == nil, set.isPlanned, let position = draft.exercises.firstIndex(where: { $0.id == exercise.id }) {
            draft.exercises[position].sets[set.index] = effort.untimedSet
        } else {
            draft.setEffort(effort, for: exercise.id)
        }
    }
}

let restChoices = [30, 45, 60, 90, 120, 150, 180, 240, 300]

func restChoices(including target: Int) -> [Int] { Set(restChoices + [target]).sorted() }

extension WorkoutSet {
    /// The same set with corrected details. Its recorded rest is unchanged.
    func replacing(_ effort: Effort, seconds: Int?) -> WorkoutSet {
        guard let timing, let seconds else { return effort.untimedSet }
        return effort.measured(seconds: seconds, restTarget: timing.restTargetSeconds, rest: timing.restSeconds)
    }
}

// MARK: Rail parts

private struct RailDot: View {
    enum Style { case done, open, next }
    let style: Style

    var body: some View {
        ZStack {
            Circle().fill(.page).frame(width: 14, height: 14)
            switch style {
            case .done: Circle().fill(.faint).frame(width: 8, height: 8)
            case .open: Circle().strokeBorder(.faint, lineWidth: 1.5).frame(width: 9, height: 9)
            case .next: Circle().fill(.brand).frame(width: 12, height: 12)
            }
        }
        .frame(width: 14)
        .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
        .accessibilityHidden(true)
    }
}

private struct RailLine: View {
    var body: some View {
        Rectangle().fill(.line).frame(width: 1).padding(.leading, 6.5).accessibilityHidden(true)
    }
}

private struct RestPanel: View {
    let clock: WorkoutClock
    let rest: WorkoutClock.Rest
    /// The exercise this rest followed, when it isn't the one on screen.
    let after: String?

    var body: some View {
        TimelineView(.periodic(from: clock.date(rest.end), by: clock.isPaused ? 3_600 : 1)) { context in
            let rested = max(0, clock.elapsed(at: context.date) - rest.end)
            let left = Double(rest.target) - rested
            VStack(alignment: .leading, spacing: 8) {
                AdaptiveRow(spacing: 6) {
                    Text(left > 0 ? "\(clockText(left.rounded(.up))) left" : "Ready")
                        .font(.headline).foregroundStyle(.rest).contentTransition(.numericText(countsDown: true))
                    Spacer(minLength: 0)
                    HStack(spacing: 6) { adjust(-15); adjust(15) }
                }
                GeometryReader { proxy in
                    ZStack(alignment: .leading) {
                        Capsule().fill(.wash)
                        Capsule().fill(.restFill)
                            .frame(width: proxy.size.width * (rest.target > 0 ? max(0, min(1, left / Double(rest.target))) : 0))
                    }
                }
                .frame(height: 4)
                .animation(.linear(duration: 1), value: rested)
                .accessibilityHidden(true)
                Text([
                    "\(clockText(rested)) rested", "\(clockText(Double(rest.target))) target", after.map { "after \($0)" }
                ].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.faint)
            }
            .monospacedDigit()
        }
        .padding(.vertical, 8)
        .padding(.leading, 24)
        .background(alignment: .leading) { RailLine() }
    }

    private func adjust(_ seconds: Int) -> some View {
        Button(seconds < 0 ? "−\(-seconds)s" : "+\(seconds)s") {
            WorkoutSession.shared.edit { $0.adjustRest(by: seconds, at: .now) }
        }
        .buttonStyle(.fit(.secondary))
        .disabled(clock.isPaused)
        .accessibilityLabel(seconds < 0 ? "Remove \(-seconds) seconds of rest" : "Add \(seconds) seconds of rest")
    }
}

// MARK: Recent sets

struct RecentSets: View {
    let id: Int
    @Environment(TrainingStore.self) private var store
    @Environment(AppRouter.self) private var router

    var body: some View {
        let sets = store.recentSets(id).value ?? []
        VStack(alignment: .leading, spacing: 12) {
            if !sets.isEmpty {
                Text("Recent Sets").font(.headline).accessibilityAddTraits(.isHeader)
                ForEach(groups(sets), id: \.first?.workoutID) { group in
                    if let first = group.first {
                        VStack(alignment: .leading, spacing: 8) {
                            Button { router.push(.workout(first.workoutID)) } label: {
                                HStack {
                                    Text(workoutDayText(first.workoutDate, first.dateIntent)).font(.subheadline.weight(.semibold))
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.faint)
                                }
                                .contentShape(.rect)
                            }
                            .buttonStyle(.row)
                            SetTable(sets: group, numbers: group.enumerated().map { $1.setOrder ?? $0 + 1 })
                        }
                    }
                }
            }
        }
        .foregroundStyle(.ink)
        .task(id: store.revision) { await store.recentSets(id).load() }
    }

    private func groups(_ sets: [LoggedSet]) -> [[LoggedSet]] {
        Dictionary(grouping: sets, by: \.workoutID).values
            .map { $0.sorted { ($0.setOrder ?? 0, $0.id) < ($1.setOrder ?? 0, $1.id) } }
            .sorted { ($0[0].workoutDate, $0[0].workoutID) > ($1[0].workoutDate, $1[0].workoutID) }
    }
}
