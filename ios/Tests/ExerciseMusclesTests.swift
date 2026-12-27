import XCTest
@testable import FitTrackCore

final class ExerciseMusclesTests: XCTestCase {
    func testToggleMovesAndRemovesWithoutDuplicating() {
        var draft = ExerciseMuscles()
        XCTAssertFalse(draft.canSave)
        draft.toggle("glutes", as: .secondary)
        XCTAssertFalse(draft.canSave)
        draft.toggle("glutes", as: .primary)
        XCTAssertTrue(draft.canSave)
        XCTAssertEqual(draft.primary, ["glutes"])
        XCTAssertEqual(draft.secondary, [])
        draft.toggle("glutes", as: .primary)
        XCTAssertEqual(draft, ExerciseMuscles())
    }

    func testCatalogEqualityIgnoresOrderButRespectsRoles() throws {
        let entry = CatalogEntry(id: "row", name: "Row", equipment: "barbell",
                                 primaryMuscles: ["middle back", "lats"], secondaryMuscles: ["biceps"])
        var draft = ExerciseMuscles(primary: ["lats", "middle back"], secondary: ["biceps"])
        XCTAssertEqual(draft.payload(for: nil), draft)
        let data = try JSONEncoder().encode(draft.payload(for: entry))
        XCTAssertEqual(try JSONDecoder().decode([String: [String]].self, from: data), ["primary": [], "secondary": []])
        draft.toggle("lats", as: .secondary)
        XCTAssertEqual(draft.payload(for: entry), draft)
        XCTAssertEqual(draft.secondary, ["lats", "biceps"])
    }

    func testOptionalChoiceOnDetail() throws {
        func detail(_ extra: String) throws -> ExerciseDetail.Info {
            let json = #"{"exercise":{"id":1,"name":"Row"\#(extra)},"sets":[]}"#
            return try JSONDecoder.api.decode(ExerciseDetail.self, from: Data(json.utf8)).exercise
        }
        XCTAssertNil(try detail("").muscles)
        let chosen = try detail(#","muscles":{"primary":["lats"],"secondary":["biceps"]}"#)
        XCTAssertEqual(chosen.muscles, ExerciseMuscles(primary: ["lats"], secondary: ["biceps"]))
    }
}
