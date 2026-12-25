import Foundation

/// The four numbers at the top of Workouts.
struct WorkoutConsistency: Equatable, Sendable {
    let total: Int
    let thisWeek: Int
    let lastWeek: Int
    let activeDaysThisMonth: Int
    let weeklyAverage: Double

    init(_ workouts: [WorkoutSummary], now: Date = .now) {
        let calendar = trainingCalendar
        let days = workouts.map { calendar.startOfDay(for: workoutDay($0.date, $0.dateIntent)) }
        let week = calendar.dateInterval(of: .weekOfYear, for: now)!
        let previous = calendar.dateInterval(of: .weekOfYear, for: calendar.date(byAdding: .weekOfYear, value: -1, to: now)!)!
        let month = calendar.dateInterval(of: .month, for: now)!
        let rollingStart = calendar.date(byAdding: .weekOfYear, value: -7, to: week.start)!
        func inside(_ interval: DateInterval) -> [Date] {
            days.filter { $0 >= interval.start && $0 < interval.end }
        }
        total = workouts.count
        thisWeek = inside(week).count
        lastWeek = inside(previous).count
        activeDaysThisMonth = Set(inside(month)).count
        weeklyAverage = (Double(days.filter { $0 >= rollingStart }.count) / 8 * 10).rounded() / 10
    }

    var comparison: String {
        if lastWeek == 0 { return thisWeek == 0 ? "No workouts yet this week" : "First week back" }
        switch thisWeek - lastWeek {
        case 0: return "Same as last week (\(lastWeek))"
        case let up where up > 0: return "Up \(up) from last week"
        case let down: return "\(-down) fewer than last week"
        }
    }
}

/// The summary cards on Analytics.
struct TrainingSummary: Equatable, Sendable {
    let workouts30Days: Int
    let weeklyAverage: Double
    let thisWeek: Int
    let currentStreak: Int
    let longestStreak: Int

    init(_ days: [ContributionData.Day], today: Date = .now) {
        let calendar = trainingCalendar
        let today = calendar.startOfDay(for: today)
        let start = calendar.date(byAdding: .day, value: -29, to: today)!
        let week = calendar.dateInterval(of: .weekOfYear, for: today)!.start
        let counts = days.compactMap { day -> (date: Date, count: Int)? in
            guard let date = day.date.flatMap(parseDay), date <= today else { return nil }
            return (date, day.workouts?.count ?? day.count ?? 0)
        }.sorted { $0.date < $1.date }

        let recent = counts.filter { $0.date >= start }
        workouts30Days = recent.reduce(0) { $0 + $1.count }
        thisWeek = recent.filter { $0.date >= week }.reduce(0) { $0 + $1.count }
        weeklyAverage = (Double(workouts30Days) / 30 * 7 * 10).rounded() / 10

        // Weeks with at least one workout, in a row.
        var longest = 0, running = 0
        var last: Date?
        for day in counts where day.count > 0 {
            let monday = calendar.dateInterval(of: .weekOfYear, for: day.date)!.start
            if monday == last { continue }
            let follows = last.map { calendar.date(byAdding: .weekOfYear, value: 1, to: $0) == monday } ?? false
            running = follows ? running + 1 : 1
            longest = max(longest, running)
            last = monday
        }
        // Last week's streak survives until this week closes.
        let previousWeek = calendar.date(byAdding: .weekOfYear, value: -1, to: week)!
        currentStreak = last.map { $0 >= previousWeek ? running : 0 } ?? 0
        longestStreak = longest
    }
}

enum ChartRange: String, CaseIterable, Identifiable, Sendable {
    case week = "W", month = "M", sixMonths = "6M", year = "Y"

    var id: Self { self }
    var bucket: Calendar.Component {
        switch self {
        case .week, .month: .day
        case .sixMonths: .weekOfYear
        case .year: .month
        }
    }
    /// Bars on screen at once. The rest scroll.
    var visibleBars: Int {
        switch self {
        case .week: 7
        case .month, .sixMonths: 26
        case .year: 12
        }
    }

    func start(of date: Date) -> Date {
        trainingCalendar.dateInterval(of: bucket, for: date)!.start
    }
}

struct ChartPoint: Equatable, Identifiable, Sendable {
    let date: Date
    let value: Double
    var workoutID: Int?
    var focus: String?
    var id: Date { date }
}

/// Groups items into unbroken day, week or month buckets, from the earliest item
/// or the range's usual span, whichever reaches further back.
func chartTimeline<Item>(
    _ items: [Item], range: ChartRange, day: (Item) -> String?, today: Date = .now
) -> [(date: Date, items: [Item])] {
    let calendar = trainingCalendar
    let today = calendar.startOfDay(for: today)
    let end = range.start(of: today)
    var buckets: [Date: [Item]] = [:]
    for item in items {
        guard let date = day(item).flatMap(parseDay), date <= today else { continue }
        buckets[range.start(of: date), default: []].append(item)
    }
    let span: Date
    switch range {
    case .week: span = calendar.date(byAdding: .day, value: -6, to: end)!
    case .month: span = calendar.date(byAdding: .day, value: -29, to: end)!
    case .sixMonths: span = calendar.date(byAdding: .weekOfYear, value: -25, to: end)!
    case .year: span = end
    }
    let start = min(buckets.keys.min() ?? span, span)
    var timeline: [(date: Date, items: [Item])] = []
    var step = 0
    // Step from the start each time: repeated month additions can drift.
    while let date = calendar.date(byAdding: range.bucket, value: step, to: start), date <= end {
        timeline.append((date, buckets[date] ?? []))
        step += 1
    }
    return timeline
}

func volumeChart(
    _ days: [ContributionData.Day], range: ChartRange, focus: String?, today: Date = .now
) -> [ChartPoint] {
    let active = days.filter { !($0.workouts ?? []).isEmpty }
    return chartTimeline(active, range: range, day: \.date, today: today).map { date, days in
        let workouts = days.flatMap { $0.workouts ?? [] }
        let volume = workouts.filter { focus == nil || $0.focus == focus }.reduce(0) { $0 + ($1.volume ?? 0) }
        let names = Set(workouts.compactMap { $0.focus?.nonEmpty }).sorted().joined(separator: ", ")
        return ChartPoint(
            date: date, value: volume.rounded(),
            focus: focus == nil && range.bucket == .day ? names.nonEmpty : nil
        )
    }
}

/// The five progress charts for an exercise.
enum ExerciseMetric: Int, CaseIterable, Identifiable, Sendable {
    case bestStrength, averageStrength, averageIntensity, bestIntensity, volume

    enum Unit: Sendable { case pounds, percent, volume }

    var id: Self { self }
    var title: String {
        switch self {
        case .bestStrength: "Best Strength Estimate"
        case .averageStrength: "Average Strength Estimate"
        case .averageIntensity: "Average Weight vs. Max"
        case .bestIntensity: "Highest Percentage of Max"
        case .volume: "Total Weight Moved"
        }
    }
    var detail: String {
        switch self {
        case .bestStrength: "What you could lift once, in pounds."
        case .averageStrength: "Your average across workouts, in pounds."
        case .averageIntensity: "Your workout average, as a percentage of your max."
        case .bestIntensity: "The highest percentage reached in one working set."
        case .volume: "Weight × reps across your working sets."
        }
    }
    var unit: Unit {
        switch self {
        case .bestStrength, .averageStrength: .pounds
        case .averageIntensity, .bestIntensity: .percent
        case .volume: .volume
        }
    }

    func value(_ point: MetricsHistory.Point) -> Double {
        switch self {
        case .bestStrength: point.bestE1RM ?? 0
        case .averageStrength: point.averageE1RM ?? 0
        case .averageIntensity: point.averageIntensity ?? 0
        case .bestIntensity: point.bestIntensity ?? 0
        case .volume: point.volume ?? 0
        }
    }

    func chart(_ points: [MetricsHistory.Point], range: ChartRange, today: Date = .now) -> [ChartPoint] {
        chartTimeline(points, range: range, day: \.date, today: today).map { date, points in
            let values = points.map(value)
            let sum = values.reduce(0, +)
            let result: Double = switch self {
            case .bestStrength, .bestIntensity: values.max() ?? 0
            case .averageStrength, .averageIntensity: values.isEmpty ? 0 : sum / Double(values.count)
            case .volume: sum
            }
            return ChartPoint(date: date, value: result, workoutID: points.count == 1 ? points[0].workoutID : nil)
        }
    }
}

func chartValueText(_ value: Double, _ unit: ExerciseMetric.Unit) -> String {
    switch unit {
    case .pounds: "\(weightText(value.rounded())) lb"
    case .percent: String(format: "%.1f%%", value)
    case .volume: "\(weightText(value.rounded())) lb × reps"
    }
}

/// Sorting, filtering and paging for the workout list.
struct WorkoutListQuery: Equatable, Sendable {
    var focus: String?
    var ascending = false
    var pageSize = 10
    var page = 1

    struct Page: Equatable, Sendable {
        let workouts: [WorkoutSummary]
        let number: Int
        let count: Int
        let total: Int
    }

    func page(of workouts: [WorkoutSummary]) -> Page {
        let matching = workouts
            .filter { focus == nil || $0.focus == focus }
            .sorted { ascending ? ($0.date, $0.id) < ($1.date, $1.id) : ($0.date, $0.id) > ($1.date, $1.id) }
        let pages = max(1, (matching.count + pageSize - 1) / pageSize)
        let number = min(max(1, page), pages)
        return Page(
            workouts: Array(matching.dropFirst((number - 1) * pageSize).prefix(pageSize)),
            number: number, count: pages, total: matching.count
        )
    }
}
