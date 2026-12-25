import XCTest
@testable import FitTrackCore

final class APITests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder.api.decode(type, from: Data(json.utf8))
    }

    func testWorkoutDetailGroupsAndRepeats() throws {
        let detail = try decode(WorkoutDetail.self, #"""
        {"summary":{"id":7,"date":"2024-01-15T10:00:00.123456Z","workout_focus":"Pull","notes":"n"},
         "durationSeconds":1800,"recommendations":[],"sets":[
          {"set_id":3,"workout_id":7,"workout_date":"2024-01-15T10:00:00Z","exercise_id":9,"exercise_name":"Farmer Carry","exercise_order":2,"set_order":1,"reps":0,"set_type":"timed","volume":0,"timing":{"kind":"carry","seconds":40,"restTargetSeconds":60,"poundsPerHand":70}},
          {"set_id":2,"workout_id":7,"workout_date":"2024-01-15T10:00:00Z","exercise_id":4,"exercise_name":"Row","exercise_order":1,"set_order":2,"reps":8,"set_type":"working","volume":800,"weight":100},
          {"set_id":1,"workout_id":7,"workout_date":"2024-01-15T10:00:00Z","exercise_id":4,"exercise_name":"Row","exercise_order":1,"set_order":1,"reps":10,"set_type":"warmup","volume":500,"weight":50}]}
        """#)
        XCTAssertEqual(detail.exercises.map(\.name), ["Row", "Farmer Carry"])
        XCTAssertEqual(detail.exercises[0].sets.map(\.id), [1, 2])
        let draft = detail.repeated(on: .now)
        XCTAssertEqual(draft.focus, "Pull")
        XCTAssertEqual(draft.exercises[0].sets.map(\.setType), [.warmup, .working])
        XCTAssertTrue(draft.exercises[1].sets.isEmpty)
        XCTAssertFalse(draft.hasTimedSets)
    }

    func testProfileDistinguishesNoneFromUnknown() throws {
        var profile = try decode(TrainingProfile.self, #"{"goals":["strength"],"movement_limitations":null}"#)
        XCTAssertNil(profile.movementLimitations)
        profile.movementLimitations = []
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(profile)) as? [String: Any])
        XCTAssertEqual(body.count, 8)
        XCTAssertTrue(body["primary_goal"] is NSNull)
        XCTAssertEqual((body["movement_limitations"] as? [String])?.count, 0)
    }

    func testStreamParsing() throws {
        var parser = EventStreamParser()
        let lines = [
            "id: 4", #"data: {"type":"delta","run_id":2,"sequence":4,"delta":"Hi"}"#, "",
            ": keep-alive", "",
            #"data: {"type":"done","message_id":8,"status":"completed","text":"Hi!","workout_draft":{"date":"2024-01-15T00:00:00Z","workoutFocus":"Push","exercises":[{"name":"Bench","sets":[{"reps":5,"setType":"working","weight":185}]}]}}"#, "\r"
        ]
        let events = try lines.compactMap { try parser.consume($0) }
        XCTAssertEqual(events.map(\.type), [.delta, .done])
        XCTAssertEqual(events[0].delta, "Hi")
        let draft = try XCTUnwrap(events[1].workoutDraft).workout(conversation: 3, run: 2, on: .now)
        XCTAssertEqual(draft.source, .chat(conversation: 3, run: 2))
        XCTAssertEqual(draft.dateIntent, DateIntent(kind: .calendar, date: "2024-01-15"))
        XCTAssertEqual(draft.exercises[0].sets[0].weight, 185)
    }

    func testTargetSummary() {
        XCTAssertEqual(ExerciseTarget(weight: 225, unit: "lb", reps: 5, frequency: 2).summary, "225 lb • 5 reps • 2x / week")
        XCTAssertNil(ExerciseTarget(version: 3).summary)
    }
}
