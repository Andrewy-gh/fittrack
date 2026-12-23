import Foundation
import XCTest
@testable import WorkoutClock

final class WorkoutTests: XCTestCase {
    func testRestExpiryDoesNotStartASetEvenAcrossRelaunch() throws {
        var workout = Workout(plan: Plan(sets: 2, restSeconds: 90))
        let zero = Date(timeIntervalSince1970: 1000)
        workout.advance(token: workout.token, at: zero)
        workout.advance(token: workout.token, at: zero + 30)
        let action = workout.token

        let saved = try PropertyListEncoder().encode(workout)
        workout = try PropertyListDecoder().decode(Workout.self, from: saved)
        XCTAssertEqual(workout.phase, .resting(started: zero + 30, deadline: zero + 120))
        XCTAssertNil(workout.completed.first?.rest)
        XCTAssertTrue(workout.advance(token: action, at: zero + 137))
        XCTAssertEqual(workout.phase, .working(started: zero + 137))
        workout.advance(token: workout.token, at: zero + 157)

        XCTAssertEqual(workout.completed, [.init(work: 30, rest: 107), .init(work: 20)])
        XCTAssertEqual(workout.phase, .complete)
        XCTAssertFalse(workout.advance(token: workout.token, at: zero + 180))
    }

    func testEarlyStartInvalidatesOtherButtonsAndOldRestAlerts() {
        var workout = Workout(plan: Plan(restSeconds: 60))
        let zero = Date(timeIntervalSince1970: 500)
        workout.advance(token: workout.token, at: zero)
        let finish = workout.token
        workout.advance(token: finish, at: zero + 10)
        let alert = workout.token
        workout.advance(token: alert, at: zero + 25)
        XCTAssertEqual(workout.completed.first?.rest, 15)
        XCTAssertFalse(workout.advance(token: alert, at: zero + 26))
        XCTAssertFalse(workout.advance(token: finish, at: zero + 27))
        workout.advance(token: workout.token, at: zero + 40)
        XCTAssertFalse(workout.advance(token: alert, at: zero + 70))
        XCTAssertEqual(workout.phase, .resting(started: zero + 40, deadline: zero + 100))
        var fresh = Workout()
        XCTAssertFalse(fresh.advance(token: alert, at: zero + 71))
    }
}
