import XCTest
@testable import FitTrackCore

final class InsightsTests: XCTestCase {
    private func day(_ text: String) -> Date { parseDay(text)!.addingTimeInterval(12 * 3600) }
    private func workout(_ id: Int, _ date: String, focus: String? = nil) -> WorkoutSummary {
        WorkoutSummary(id: id, date: day(date), focus: focus)
    }

    func testConsistencyUsesMondayWeeks() {
        // Sunday the 14th still belongs to the week of Monday the 8th.
        let summary = WorkoutConsistency(
            [workout(1, "2024-01-08"), workout(2, "2024-01-14"), workout(3, "2024-01-15"), workout(4, "2023-12-31")],
            now: day("2024-01-16")
        )
        XCTAssertEqual(summary.total, 4)
        XCTAssertEqual(summary.thisWeek, 1)
        XCTAssertEqual(summary.lastWeek, 2)
        XCTAssertEqual(summary.activeDaysThisMonth, 3)
        XCTAssertEqual(summary.weeklyAverage, 0.5)
        XCTAssertEqual(summary.comparison, "1 fewer than last week")
    }

    func testCalendarDatesNeverMoveBetweenZones() {
        let intent = DateIntent(kind: .calendar, date: "2024-01-15")
        let midnightUTC = parseTimestamp("2024-01-15T00:00:00Z")!
        XCTAssertEqual(workoutDayText(midnightUTC, intent), "Mon 01/15/2024")
        XCTAssertNil(workoutTimeText(midnightUTC, intent))
    }

    func testStreakCarriesOverFromLastWeek() {
        let days = ["2024-01-02", "2024-01-08", "2024-01-10", "2024-01-15"].map {
            ContributionData.Day(date: $0, count: 9, workouts: [.init(id: 1)])
        }
        let open = TrainingSummary(days, today: day("2024-01-23"))
        XCTAssertEqual(open.currentStreak, 3)
        XCTAssertEqual(open.workouts30Days, 4)
        XCTAssertEqual(open.thisWeek, 0)
        let broken = TrainingSummary(days, today: day("2024-01-29"))
        XCTAssertEqual(broken.currentStreak, 0)
        XCTAssertEqual(broken.longestStreak, 3)
    }

    func testTimelineHasNoGapsAndReachesTheFirstItem() {
        let today = day("2024-03-15")
        XCTAssertEqual(chartTimeline([String](), range: .week, day: { $0 }, today: today).count, 7)
        XCTAssertEqual(chartTimeline([String](), range: .month, day: { $0 }, today: today).count, 30)
        XCTAssertEqual(chartTimeline([String](), range: .sixMonths, day: { $0 }, today: today).count, 26)
        let years = chartTimeline(["2022-12-31", "2024-03-01", "2024-04-01"], range: .year, day: { $0 }, today: today)
        XCTAssertEqual(years.count, 16)
        XCTAssertEqual(years.first.map { dayKey($0.date) }, "2022-12-01")
        XCTAssertEqual(years.last?.items, ["2024-03-01"])
        // Crossing a daylight saving change must not drop or repeat a day.
        let days = chartTimeline(["2024-02-01"], range: .month, day: { $0 }, today: today)
        XCTAssertEqual(Set(days.map { dayKey($0.date) }).count, 44)
    }

    func testMetricBuckets() {
        let points = [
            MetricsHistory.Point(date: "2024-03-14", workoutID: 1, bestE1RM: 200, averageE1RM: 180, volume: 1000),
            MetricsHistory.Point(date: "2024-03-14T18:00:00Z", workoutID: 2, bestE1RM: 210, averageE1RM: 190, volume: 500),
            MetricsHistory.Point(date: "2024-03-15", workoutID: 3, bestE1RM: 205, averageE1RM: 185, volume: 800)
        ]
        let today = day("2024-03-15")
        XCTAssertEqual(ExerciseMetric.bestStrength.chart(points, range: .week, today: today).suffix(2).map(\.value), [210, 205])
        XCTAssertEqual(ExerciseMetric.averageStrength.chart(points, range: .week, today: today).suffix(2).map(\.value), [185, 185])
        let volume = ExerciseMetric.volume.chart(points, range: .week, today: today).suffix(2)
        XCTAssertEqual(volume.map(\.value), [1500, 800])
        XCTAssertEqual(volume.map(\.workoutID), [nil, 3])
    }

    func testListPaging() {
        let workouts = (1...23).map { workout($0, "2024-01-\(String(format: "%02d", $0))", focus: $0 % 2 == 0 ? "Push" : nil) }
        var query = WorkoutListQuery()
        XCTAssertEqual(query.page(of: workouts).workouts.first?.id, 23)
        query.page = 9
        XCTAssertEqual(query.page(of: workouts).number, 3)
        XCTAssertEqual(query.page(of: workouts).workouts.count, 3)
        query.focus = "Push"
        query.ascending = true
        query.page = 1
        XCTAssertEqual(query.page(of: workouts).workouts.first?.id, 2)
        XCTAssertEqual(query.page(of: workouts).total, 11)
    }

    func testFormatting() {
        XCTAssertEqual(weightText(1234567), "1,234,567")
        XCTAssertEqual(weightText(-1000), "-1,000")
        XCTAssertEqual(weightText(102.5), "102.5")
        XCTAssertEqual(weightText(nil), "0")
        XCTAssertEqual(clockText(4_505), "75:05")
        XCTAssertEqual(parseTimestamp("2024-01-15T10:00:00.250Z"), parseTimestamp("2024-01-15T05:00:00-05:00")!.addingTimeInterval(0.25))
    }
}
