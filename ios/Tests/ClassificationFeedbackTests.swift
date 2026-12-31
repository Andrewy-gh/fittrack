import XCTest
@testable import FitTrackCore

final class ClassificationFeedbackTests: XCTestCase {
    func testReplacementCardConsumesOnlyItsOwnSuccessfulClearOnce() {
        var feedback = ClassificationFeedback()
        XCTAssertTrue(feedback.begin(1))
        XCTAssertFalse(feedback.begin(1))
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: true))
        XCTAssertEqual(feedback[1], .saving)
        feedback.succeeded(1, catalogID: "")
        XCTAssertFalse(feedback.consumeClear(2, isUnclassified: true))
        XCTAssertTrue(feedback.consumeClear(1, isUnclassified: true))
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: true))
        XCTAssertNil(feedback[1])
    }

    func testFailureStaysInlineUntilRetryAndSelectionDoesNotRequestFocus() {
        var feedback = ClassificationFeedback()
        XCTAssertTrue(feedback.begin(1))
        feedback.failed(1)
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: true))
        XCTAssertEqual(feedback[1], .failed)
        XCTAssertTrue(feedback.begin(1))
        XCTAssertEqual(feedback[1], .saving)
        feedback.succeeded(1, catalogID: "row")
        XCTAssertNil(feedback[1])
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: true))
    }

    func testReclassificationDiscardsStaleClear() {
        var feedback = ClassificationFeedback()
        XCTAssertTrue(feedback.begin(1))
        feedback.succeeded(1, catalogID: "")
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: false))
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: true))
    }

    func testNewWriteSupersedesPendingFocusEvenIfItFails() {
        var feedback = ClassificationFeedback()
        XCTAssertTrue(feedback.begin(1))
        feedback.succeeded(1, catalogID: "")
        XCTAssertTrue(feedback.begin(1))
        feedback.failed(1)
        XCTAssertFalse(feedback.consumeClear(1, isUnclassified: true))
        XCTAssertEqual(feedback[1], .failed)
    }
}
