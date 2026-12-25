import XCTest
@testable import FitTrackCore

final class GuestStoreTests: XCTestCase {
    func testSampleMatchesTheWebDemo() throws {
        let store = GuestStore.sample()
        XCTAssertEqual(store.summaries.map(\.focus), ["Lower Body", "Upper Body Push", "Lower Body"])
        let detail = try XCTUnwrap(store.detail(store.summaries[0].id))
        XCTAssertEqual(detail.sets.reduce(0) { $0 + $1.volume }, 6_935)
        XCTAssertEqual(detail.sets.count, 10)
        let squat = try XCTUnwrap(store.exerciseList.first { $0.name == "Barbell Squat" })
        XCTAssertEqual(store.best(squat.id)?.value ?? 0, 227.5, accuracy: 0.001)
        XCTAssertEqual(store.recentSets(squat.id).map(\.setOrder), [4, 3, 2])
        XCTAssertEqual(store.contributions.last?.count, 8)
        XCTAssertEqual(store.contributions.last?.level, 2)
        XCTAssertEqual(store.metrics(squat.id).count, 2)
    }

    func testSavingAndDeleting() throws {
        var store = GuestStore.sample()
        var draft = WorkoutDraft(date: .now)
        draft.exercises = [WorkoutExercise(name: "Curl", sets: [WorkoutSet(reps: 10, setType: .working, weight: 30)])]
        store.save(draft.request(at: .now), id: nil)
        XCTAssertEqual(store.workouts.count, 4)
        XCTAssertEqual(store.exercises.count, 6)
        let curl = try XCTUnwrap(store.exercises.last)
        store.deleteExercise(curl.id)
        XCTAssertEqual(store.detail(store.summaries[0].id)?.sets.count, 0)
        XCTAssertEqual(try JSONDecoder().decode(GuestStore.self, from: JSONEncoder().encode(store)), store)
    }

    func testMaxesFollowTheWorkoutsTheyCameFrom() throws {
        var store = GuestStore.sample()
        let squat = try XCTUnwrap(store.exercises.first { $0.name == "Barbell Squat" })
        XCTAssertEqual(try XCTUnwrap(squat.historical), 227.5, accuracy: 0.001)
        store.deleteWorkout(try XCTUnwrap(squat.historicalWorkout))
        XCTAssertEqual(try XCTUnwrap(store.exercises.first { $0.id == squat.id }?.historical), 215.83, accuracy: 0.01)
    }
}
