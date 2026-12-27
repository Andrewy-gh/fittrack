import XCTest
@testable import FitTrackCore

final class RestAlertTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_700_000_000)
    private func at(_ seconds: Double) -> Date { start.addingTimeInterval(seconds) }

    private func resting(target: Int = 90) throws -> WorkoutDraft {
        var draft = WorkoutDraft(date: start)
        draft.exercises = [WorkoutExercise(
            name: "Bench Press", sets: Array(repeating: WorkoutSet(reps: 8, setType: .working, weight: 185), count: 3)
        )]
        draft.start(try XCTUnwrap(draft.upcoming), restTarget: target, at: start)
        draft.finish(at: at(30))
        return draft
    }

    func testDefaultPlan() throws {
        let draft = try resting()
        let alerts = AlertSettings().alerts(for: draft, after: at(30))
        XCTAssertEqual(alerts.map(\.kind), [.headsUp, .restOver, .reminder(1), .reminder(2)])
        XCTAssertEqual(alerts.map(\.date), [at(110), at(120), at(180), at(240)])
        XCTAssertEqual(alerts[1].title, "Rest over")
        XCTAssertEqual(alerts[1].body, "Next: Bench Press · Set 2 of 3 · 185 lb × 8 reps")
        XCTAssertEqual(alerts[3].title, "Still resting · 2:00 over")
        XCTAssertTrue(alerts.allSatisfy { $0.canStart && $0.token == draft.clock?.token })
        XCTAssertEqual(Set(alerts.map(\.id)).count, 4)
    }

    func testOnlyFutureAlertsAreScheduled() throws {
        let alerts = AlertSettings().alerts(for: try resting(), after: at(130))
        XCTAssertEqual(alerts.map(\.kind), [.reminder(1), .reminder(2)])
    }

    func testChangingTheTargetMovesARunningRest() throws {
        var draft = try resting()
        draft.setRestTarget(60, for: draft.exercises[0].id)
        XCTAssertEqual(AlertSettings().alerts(for: draft, after: at(31)).map(\.date), [at(80), at(90), at(150), at(210)])
    }

    func testPausingStartingOrTurningOffClearsThePlan() throws {
        var draft = try resting()
        var off = AlertSettings()
        off.enabled = false
        XCTAssertTrue(off.alerts(for: draft, after: at(30)).isEmpty)
        XCTAssertTrue(AlertSettings().alerts(for: nil, after: at(30)).isEmpty)

        var paused = draft
        paused.clock?.togglePause(at: at(40))
        XCTAssertTrue(AlertSettings().alerts(for: paused, after: at(40)).isEmpty)
        // Resuming shifts every alert by the length of the pause.
        paused.clock?.togglePause(at: at(100))
        XCTAssertEqual(AlertSettings().alerts(for: paused, after: at(100))[1].date, at(180))

        draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: at(50))
        XCTAssertTrue(AlertSettings().alerts(for: draft, after: at(50)).isEmpty)
    }

    func testShortRestSkipsTheHeadsUp() throws {
        let alerts = AlertSettings().alerts(for: try resting(target: 12), after: at(30))
        XCTAssertEqual(alerts.first?.kind, .restOver)
    }

    func testPrivateAlertsNameNoExercise() throws {
        var settings = AlertSettings()
        settings.showsDetails = false
        for alert in settings.alerts(for: try resting(), after: at(30)) {
            XCTAssertFalse(alert.body.contains("Bench"))
            XCTAssertFalse(alert.body.contains("185"))
        }
    }

    func testCarryTarget() {
        var draft = WorkoutDraft(date: start)
        draft.exercises = [WorkoutExercise(name: "Farmer Carry")]
        let id = draft.exercises[0].id
        draft.setEffort(Effort(kind: .carry, carryTarget: 40, poundsPerHand: 70), for: id)
        draft.start(draft.upcoming(for: id)!, restTarget: 60, leadIn: 5, at: start)
        let alerts = AlertSettings().alerts(for: draft, after: start)
        XCTAssertEqual(alerts.map(\.kind), [.carryTarget])
        XCTAssertEqual(alerts.first?.date, at(45))
        XCTAssertEqual(alerts.first?.canStart, false)
    }

    func testOlderSettingsKeepTheirValues() throws {
        let settings = try JSONDecoder().decode(
            AlertSettings.self, from: Data(#"{"enabled":false,"headsUp":30,"sound":"removed"}"#.utf8)
        )
        XCTAssertFalse(settings.enabled)
        XCTAssertEqual(settings.headsUp, 30)
        XCTAssertEqual(settings.sound, .chime)
        XCTAssertEqual(settings.reminderCount, AlertSettings().reminderCount)
    }

    func testOnlyAlertsWithinSevenDaysOfferStart() throws {
        var draft = try resting()
        draft.clock?.origin = at(120 - Double(maximumSeconds))
        draft.clock?.phase = .rest(.init(
            exercise: draft.exercises[0].id, index: 0, end: Double(maximumSeconds - 90), target: 90
        ))
        let alerts = AlertSettings().alerts(for: draft, after: at(30))
        XCTAssertEqual(alerts.map(\.canStart), [true, true, false, false])
    }
}
