import XCTest
@testable import FitTrackCore

final class WorkoutDraftTests: XCTestCase {
    private let start = Date(timeIntervalSince1970: 1_700_000_000)
    private func at(_ seconds: Double) -> Date { start.addingTimeInterval(seconds) }

    private func draft(planned: Int = 0) -> WorkoutDraft {
        var draft = WorkoutDraft(date: start)
        let sets = Array(repeating: WorkoutSet(reps: 8, setType: .working, weight: 185), count: planned)
        draft.exercises = [
            WorkoutExercise(name: "Bench Press", sets: sets), WorkoutExercise(name: "Row", sets: sets)
        ]
        draft.current = draft.exercises[0].id
        return draft
    }

    private func started(planned: Int = 3) throws -> WorkoutDraft {
        var draft = draft(planned: planned)
        XCTAssertTrue(draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: start))
        return draft
    }

    func testFinishRecordsWorkAndNextStartRecordsActualRest() throws {
        var draft = try started()
        XCTAssertTrue(draft.finish(at: at(30)))
        XCTAssertEqual(draft.exercises[0].sets[0].timing?.seconds, 30)
        XCTAssertNil(draft.exercises[0].sets[0].timing?.restSeconds)

        // Rest runs far past its target, and the set still starts from a tap.
        XCTAssertEqual(draft.upcoming?.index, 1)
        XCTAssertTrue(draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: at(230)))
        XCTAssertTrue(draft.finish(at: at(260)))
        XCTAssertEqual(draft.exercises[0].sets[0].timing?.restSeconds, 200)
        XCTAssertNil(draft.exercises[0].sets[1].timing?.restSeconds)
    }

    func testCancelRestoresTheRestItInterrupted() throws {
        var draft = try started()
        draft.finish(at: at(30))
        let rest = draft.clock?.rest
        draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: at(60))
        draft.cancelSet()
        XCTAssertEqual(draft.clock?.rest, rest)
        XCTAssertNil(draft.exercises[0].sets[0].timing?.restSeconds)
    }

    func testTokenNamesOneStep() throws {
        var draft = try started()
        let working = draft.clock?.token
        draft.finish(at: at(30))
        let resting = draft.clock?.token
        XCTAssertNotEqual(working, resting)
        // Stretching a rest is the same step, so both of two quick taps count.
        draft.adjustRest(by: 15, at: at(40))
        draft.adjustRest(by: 15, at: at(40))
        XCTAssertEqual(draft.clock?.token, resting)
        XCTAssertEqual(draft.clock?.rest?.target, 120)
    }

    func testAddingRestAfterTheTargetCountsFromNow() throws {
        var draft = try started()
        draft.finish(at: at(30))
        draft.adjustRest(by: 15, at: at(230))
        XCTAssertEqual(draft.clock?.rest?.target, 215)
        for _ in 0..<20 { draft.adjustRest(by: -15, at: at(230)) }
        XCTAssertEqual(draft.clock?.rest?.target, 0)
    }

    func testPauseStopsWorkAndRestAndBlocksActions() throws {
        var draft = try started()
        draft.finish(at: at(30))
        draft.clock?.togglePause(at: at(40))
        XCTAssertFalse(draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: at(500)))
        draft.clock?.togglePause(at: at(1_040))
        draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: at(1_050))
        draft.finish(at: at(1_060))
        XCTAssertEqual(draft.exercises[0].sets[0].timing?.restSeconds, 20)
    }

    func testEditingTheTimeKeepsRestTaken() throws {
        var draft = try started()
        draft.finish(at: at(30))
        draft.clock?.togglePause(at: at(50))
        draft.clock?.setElapsed(600)
        XCTAssertEqual(draft.clock?.elapsed(at: at(999)), 600)
        XCTAssertEqual(draft.clock?.rest?.end, 580)
    }

    func testCarryLeadInRecordsNothingUntilItEnds() throws {
        var draft = WorkoutDraft(date: start)
        draft.exercises = [WorkoutExercise(name: "Farmer Carry")]
        let id = draft.exercises[0].id
        XCTAssertEqual(draft.upcoming(for: id)?.effort.kind, .carry)
        XCTAssertFalse(draft.start(try XCTUnwrap(draft.upcoming(for: id)), restTarget: 60, leadIn: 5, at: start))

        draft.setEffort(Effort(kind: .carry, carryTarget: 40, poundsPerHand: 70), for: id)
        XCTAssertTrue(draft.start(try XCTUnwrap(draft.upcoming(for: id)), restTarget: 60, leadIn: 5, at: start))
        XCTAssertFalse(draft.finish(at: at(3)))
        XCTAssertTrue(draft.finish(at: at(45)))
        let set = draft.exercises[0].sets[0]
        XCTAssertEqual(set.setType, .timed)
        XCTAssertEqual(set.reps, 0)
        XCTAssertEqual(set.timing?.seconds, 40)
        XCTAssertEqual(set.timing?.poundsPerHand, 70)
        XCTAssertNil(set.timing?.speedMph)
    }

    func testPlannedWorkoutMovesToTheNextExercise() throws {
        var draft = draft(planned: 1)
        draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: start)
        draft.finish(at: at(30))
        XCTAssertEqual(draft.upcoming?.name, "Row")
        // With nothing planned, the same exercise simply continues.
        draft.exercises[1].sets = []
        XCTAssertEqual(draft.upcoming?.name, "Bench Press")
        XCTAssertEqual(draft.upcoming?.effort.weight, 185)
        XCTAssertEqual(draft.upcoming?.isPlanned, false)
    }

    func testRemovingSetsKeepsRestOnTheRightSet() throws {
        var draft = try started()
        draft.finish(at: at(30))
        draft.start(try XCTUnwrap(draft.upcoming), restTarget: 90, at: at(60))
        draft.finish(at: at(90))
        let id = draft.exercises[0].id
        draft.removeSet(0, from: id)
        XCTAssertEqual(draft.clock?.rest?.index, 0)
        draft.removeSet(0, from: id)
        XCTAssertEqual(draft.clock?.phase, .ready)
        draft.removeExercise(id)
        XCTAssertNil(draft.current)
    }

    func testSaveErrorsMatchTheWebApp() throws {
        var draft = WorkoutDraft(date: start)
        XCTAssertEqual(draft.saveError(at: start), "Add an exercise and a set to save this workout.")
        draft.exercises = [WorkoutExercise(name: "Row")]
        XCTAssertEqual(draft.saveError(at: start), "Add a set to Row or remove it before saving.")
        draft = try started()
        XCTAssertEqual(draft.saveError(at: start), "Finish or cancel the active set before saving.")
        draft.finish(at: at(30))
        XCTAssertNil(draft.saveError(at: at(60)))
        draft.notes = String(repeating: "x", count: 257)
        XCTAssertEqual(draft.saveError(at: at(60)), "Notes must be 256 characters or less.")
        draft.notes = ""
        XCTAssertNotNil(draft.saveError(at: at(700_000)))
    }

    /// The API rejects unknown fields, so the body must hold exactly these.
    func testRequestBody() throws {
        var draft = try started(planned: 1)
        draft.finish(at: at(30))
        draft.source = .assistant(id: "abc")
        draft.notes = "  felt good "
        draft.exercises[0].catalogID = "bench"
        let data = try JSONEncoder().encode(draft.request(at: at(60)))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(
            Set(body.keys), ["assistantDraftId", "date", "dateIntent", "durationSeconds", "exercises", "notes"]
        )
        XCTAssertEqual(body["date"] as? String, "2023-11-14T22:13:20Z")
        XCTAssertEqual(body["durationSeconds"] as? Int, 60)
        XCTAssertEqual(body["notes"] as? String, "felt good")
        XCTAssertEqual(body["dateIntent"] as? [String: String], ["kind": "instant"])
        let exercises = try XCTUnwrap(body["exercises"] as? [[String: Any]])
        XCTAssertEqual(Set(exercises[0].keys), ["name", "catalog_id", "sets"])
        XCTAssertEqual(Set(exercises[1].keys), ["name", "sets"])
        let set = try XCTUnwrap((exercises[0]["sets"] as? [[String: Any]])?.first)
        XCTAssertEqual(Set(set.keys), ["reps", "setType", "weight", "timing"])
        let timing = try XCTUnwrap(set["timing"] as? [String: Any])
        XCTAssertEqual(Set(timing.keys), ["kind", "seconds", "restTargetSeconds"])
    }

    func testDraftSurvivesStorage() throws {
        var draft = try started()
        draft.finish(at: at(30))
        draft.setRestTarget(120, for: draft.exercises[0].id)
        let restored = try JSONDecoder().decode(WorkoutDraft.self, from: JSONEncoder().encode(draft))
        XCTAssertEqual(restored, draft)
        XCTAssertEqual(restored.clock?.token, draft.clock?.token)
    }

    func testLegacyDraftKeepsItsIdentity() throws {
        let data = Data(#"""
        {"id":"CB5D66AF-495E-4F11-94BC-89A87A92C791","source":{"manual":{}},"date":721692800,
         "dateIntent":{"kind":"instant"},"notes":"old note","focus":"Pull","restTargets":[],
         "exercises":[{"id":"A54D54D9-9B2E-436A-B7F7-15399DC736C2","name":"Row",
                       "sets":[{"reps":5,"setType":"working","weight":80}]}]}
        """#.utf8)
        let draft = try JSONDecoder().decode(WorkoutDraft.self, from: data)
        XCTAssertEqual(draft.saveKey?.uuidString, "CB5D66AF-495E-4F11-94BC-89A87A92C791")
        XCTAssertEqual(draft.notes, "old note")
        XCTAssertEqual(draft.exercises.first?.sets.first?.reps, 5)
    }

    func testRetryAfterRelaunchKeepsKeyAndTimeEvenIfLaterEdited() throws {
        var draft = try started()
        draft.finish(at: at(30))
        draft.pauseForSave(at: at(70))
        let request = draft.request(at: at(70))
        XCTAssertEqual(request.durationSeconds, 70)
        let key = try XCTUnwrap(draft.saveKey)
        var retry = try JSONDecoder().decode(WorkoutDraft.self, from: JSONEncoder().encode(draft))
        retry.pauseForSave(at: at(200))
        XCTAssertEqual(retry.request(at: at(200)), request)
        XCTAssertEqual(retry.saveKey, key)
        retry.notes = "Changed after losing the response"
        XCTAssertNotEqual(retry.request(at: at(250)), request)
        XCTAssertEqual(retry.saveKey, key)
        XCTAssertNotEqual(WorkoutDraft().saveKey, key)
        XCTAssertNil(WorkoutDraft(source: .assistant(id: "proposal")).saveKey)
    }

    func testOnlyEditSendsLoadedVersion() throws {
        let detail = try JSONDecoder.api.decode(WorkoutDetail.self, from: Data(#"{"version":7,"sets":[]}"#.utf8))
        let draft = draft(planned: 1)
        let edit = draft.request(at: start, expectedVersion: detail.version)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(edit)) as? [String: Any])
        XCTAssertEqual(body["expectedVersion"] as? Int, 7)
        XCTAssertNil(draft.request(at: start).expectedVersion)
    }

    func testStartLimitAndCorrection() throws {
        var draft = draft(planned: 1)
        draft.clock = WorkoutClock(origin: start)
        let limit = Double(maximumSeconds)
        let next = try XCTUnwrap(draft.upcoming)
        XCTAssertTrue(draft.canStart(at: at(limit)))
        XCTAssertFalse(draft.canStart(at: at(limit + 1)))
        XCTAssertFalse(draft.start(next, restTarget: 90, at: at(limit + 1)))
        draft.clock?.togglePause(at: at(limit + 2))
        draft.clock?.setElapsed(60)
        XCTAssertFalse(draft.canStart(at: at(limit + 3)))
        draft.clock?.togglePause(at: at(limit + 4))
        XCTAssertTrue(draft.canStart(at: at(limit + 5)))
        XCTAssertTrue(draft.start(next, restTarget: 90, at: at(limit + 5)))
        XCTAssertFalse(draft.canStart(at: at(limit + 6)))
    }
}
