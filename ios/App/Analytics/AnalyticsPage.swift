import SwiftUI

struct AnalyticsPage: View {
    @Environment(TrainingStore.self) private var store
    @State private var range = ChartRange.month
    @State private var focus: String?
    @State private var exercise: Int?

    var body: some View {
        Page(refresh: { await store.contributions.load(force: true) }) {
            PageTitle("Analytics")
            ResourceView(resource: store.contributions) { days in
                StatGrid(stats: stats(TrainingSummary(days)))
                VStack(alignment: .leading, spacing: 14) {
                    SectionTitle("Activity")
                    ActivityHeatmap(days: days)
                }
                volume(days)
            }
            progress
        }
        .toolbar(.hidden, for: .navigationBar)
        .task(id: store.revision) { await store.contributions.load() }
        .task(id: store.revision) { await store.exercises.load() }
        .task(id: store.revision) { await store.workouts.load() }
    }

    private func stats(_ summary: TrainingSummary) -> [Stat] {
        [
            Stat(label: "Workouts (30d)", icon: "calendar", value: "\(summary.workouts30Days)"),
            Stat(
                label: "Avg / Week", icon: "chart.bar", value: weightText(summary.weeklyAverage), detail: "Rolling 30 days"
            ),
            Stat(
                label: "This Week", icon: "waveform.path.ecg", value: "\(summary.thisWeek)",
                suffix: summary.thisWeek == 1 ? "workout" : "workouts"
            ),
            Stat(
                label: "Streak", icon: "chart.line.uptrend.xyaxis", value: "\(summary.currentStreak)",
                suffix: summary.currentStreak == 1 ? "week" : "weeks",
                detail: summary.currentStreak > 0 && summary.currentStreak == summary.longestStreak
                    ? "Your best yet" : "Best: \(count(summary.longestStreak, "week"))"
            )
        ]
    }

    private func volume(_ days: [ContributionData.Day]) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            SectionTitle("Workout Volume")
            RangePicker(range: $range)
            Menu {
                Picker("Focus", selection: $focus) {
                    Text("All focus types").tag(String?.none)
                    ForEach(store.focuses, id: \.self) { Text($0).tag(String?.some($0)) }
                }
            } label: { SelectLabel(text: focus ?? "All focus types", fullWidth: true) }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.headline).foregroundStyle(.ink)
                Text(focus.map { "Working-set volume for \($0)." } ?? "Working-set volume across all workouts.").caption()
            }
            TrainingChart(points: volumeChart(days, range: range, focus: focus), range: range, unit: .volume)
        }
    }

    private var title: String {
        switch range.bucket {
        case .month: "Monthly Volume"
        case .weekOfYear: "Weekly Volume"
        default: "Daily Volume"
        }
    }

    private var progress: some View {
        VStack(alignment: .leading, spacing: 16) {
            SectionTitle("Exercise Progress")
            ResourceView(resource: store.exercises) { exercises in
                if let chosen = exercises.first(where: { $0.id == exercise }) ?? exercises.first {
                    Menu {
                        Picker("Exercise", selection: Binding { chosen.id } set: { exercise = $0 }) {
                            ForEach(exercises) { Text($0.name).tag($0.id) }
                        }
                    } label: { SelectLabel(text: chosen.name, fullWidth: true) }
                    ExerciseProgress(id: chosen.id, showsTitle: false).id(chosen.id)
                } else {
                    Placeholder(text: "Add an exercise first to see analytics.")
                }
            }
        }
    }
}

/// A year of training days, newest on the right.
private struct ActivityHeatmap: View {
    let days: [ContributionData.Day]
    @Environment(AppRouter.self) private var router
    @State private var selected: Date?

    private struct Week: Identifiable {
        let id: Date
        let days: [Date?]
        var month: String?
    }

    var body: some View {
        let known = Dictionary(days.compactMap { day in day.date.flatMap(parseDay).map { ($0, day) } }) { first, _ in first }
        VStack(alignment: .leading, spacing: 12) {
            ViewThatFits(in: .horizontal) {
                grid(known)
                ScrollView(.horizontal) { grid(known) }.scrollIndicators(.hidden).defaultScrollAnchor(.trailing)
            }
            HStack(spacing: 4) {
                Text("Less")
                ForEach(0..<5, id: \.self) { RoundedRectangle(cornerRadius: 3).fill(color($0)).frame(width: 12, height: 12) }
                Text("More")
            }
            .font(.caption).foregroundStyle(.faint)
            .accessibilityHidden(true)
            if let selected { details(selected, known[selected]) }
        }
    }

    private func grid(_ known: [Date: ContributionData.Day]) -> some View {
        HStack(alignment: .top, spacing: 4) {
            ForEach(weeks(known)) { week in
                VStack(spacing: 4) {
                    // The label is wider than its column, so it must not size it.
                    Color.clear.frame(width: 16, height: 14).overlay(alignment: .leading) {
                        if let month = week.month { Text(month).font(.caption2).foregroundStyle(.faint).fixedSize() }
                    }
                    ForEach(0..<7, id: \.self) { index in square(week.days[index], known) }
                }
            }
        }
    }

    private func weeks(_ known: [Date: ContributionData.Day]) -> [Week] {
        let calendar = trainingCalendar
        let today = calendar.startOfDay(for: .now)
        let current = calendar.dateInterval(of: .weekOfYear, for: today)!.start
        let earliest = known.keys.min().flatMap { calendar.dateInterval(of: .weekOfYear, for: $0)?.start } ?? current
        let span = calendar.dateComponents([.weekOfYear], from: earliest, to: current).weekOfYear ?? 0
        let total = min(52, max(12, span))
        var lastMonth: Int?
        var weeks: [Week] = (0...total).reversed().map { back in
            let monday = calendar.date(byAdding: .weekOfYear, value: -back, to: current)!
            let days = (0..<7).map { calendar.date(byAdding: .day, value: $0, to: monday).flatMap { $0 <= today ? $0 : nil } }
            let month = calendar.component(.month, from: monday)
            defer { lastMonth = month }
            return Week(
                id: monday, days: days, month: month == lastMonth ? nil : monday.formatted(.dateTime.month(.abbreviated))
            )
        }
        // The first month may have only a week or two on the chart, too narrow for its name.
        if weeks.dropFirst().prefix(2).contains(where: { $0.month != nil }) { weeks[0].month = nil }
        return weeks
    }

    @ViewBuilder private func square(_ date: Date?, _ known: [Date: ContributionData.Day]) -> some View {
        if let date {
            let day = known[date]
            RoundedRectangle(cornerRadius: 3).fill(color(day?.level ?? 0))
                .overlay { if selected == date { RoundedRectangle(cornerRadius: 3).strokeBorder(.ink, lineWidth: 1.5) } }
                .frame(width: 16, height: 16)
                .onTapGesture { selected = selected == date ? nil : date }
                .accessibilityElement()
                .accessibilityAddTraits(.isButton)
                .accessibilityHidden(day == nil)
                .accessibilityLabel("""
                    \(date.formatted(date: .long, time: .omitted)), \(count(day?.count ?? 0, "working set"))
                    """)
        } else {
            Color.clear.frame(width: 16, height: 16)
        }
    }

    private func color(_ level: Int) -> Color { level == 0 ? .wash : .brandText.opacity(Double(min(level, 4)) * 0.2) }

    private func details(_ date: Date, _ day: ContributionData.Day?) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(date.formatted(.dateTime.weekday(.wide).month(.wide).day())).font(.subheadline.weight(.semibold))
                Text(count(day?.count ?? 0, "working set")).font(.caption).foregroundStyle(.faint)
            }
            ForEach(Array((day?.workouts ?? []).enumerated()), id: \.offset) { _, workout in
                Button { if let id = workout.id { router.push(.workout(id)) } } label: {
                    HStack {
                        Text(workout.focus?.nonEmpty ?? "Workout")
                        Spacer()
                        Text("\(weightText(workout.volume)) vol").foregroundStyle(.faint).monospacedDigit()
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.faint)
                    }
                    .font(.subheadline)
                    .frame(minHeight: 32)
                    .contentShape(.rect)
                }
                .buttonStyle(.row)
            }
        }
        .foregroundStyle(.ink)
        .card()
    }
}
