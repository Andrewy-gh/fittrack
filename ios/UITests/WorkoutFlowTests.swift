import XCTest

/// Drives the demo end to end on a simulator, including the system parts that
/// unit tests can't reach: notifications and the Live Activity.
@MainActor
final class WorkoutFlowTests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws {
        continueAfterFailure = false
        app.launchArguments = ["-demo", "-isolated-demo"]
        app.launch()
    }

    func testRestAlertsWhileLoggingAWorkout() {
        openBenchPress()
        capture("exercise")

        // A new exercise has no reps yet, so starting asks for them first.
        button("Start set").tap()
        capture("set-editor-empty")
        let weight = app.textFields["Weight (lb)"], reps = app.textFields["Reps"]
        XCTAssertTrue(weight.waitForExistence(timeout: 5))
        weight.tap()
        weight.typeText("185")
        reps.tap()
        reps.typeText("8")
        capture("set-editor")
        button("Start timer").tap()
        allowNotifications()

        XCTAssertTrue(button("Finish set").waitForExistence(timeout: 5))
        capture("set-running")
        button("Finish set").tap()
        XCTAssertTrue(app.staticTexts["185 lb × 8 reps"].firstMatch.waitForExistence(timeout: 5))
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Rest target'")).firstMatch.tap()
        button("0:30").tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS '0:30 target'")).firstMatch.waitForExistence(timeout: 5))
        capture("resting")

        // From here on each check stands alone, so one failure still shows the rest.
        continueAfterFailure = true
        XCTAssertTrue(notification("10 seconds left").waitForExistence(timeout: 40), "The heads-up never arrived")
        capture("heads-up")
        XCUIDevice.shared.press(.home)
        capture("home-resting")
        // Banners leave within seconds, but the Lock Screen keeps what was delivered.
        Thread.sleep(forTimeInterval: 10)
        capture("rest-over")
        lockAndWake()
        capture("lock-screen")
        XCTAssertTrue(notification("Rest over").waitForExistence(timeout: 5), "The rest alert never arrived")
        // iOS asks about Live Activities the first time one is on the Lock Screen.
        let allow = springboard.buttons["Allow"].firstMatch
        if allow.exists { allow.tap() }
        let start = springboard.buttons["Start set"].firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 5), "The Live Activity isn’t on the Lock Screen")
        start.tap()
        XCTAssertTrue(
            springboard.buttons["Finish set"].firstMatch.waitForExistence(timeout: 30),
            "Starting from the Lock Screen did nothing"
        )
        capture("lock-screen-working")

        app.activate()
        capture("after-lock-screen")
        XCTAssertTrue(button("Finish set").waitForExistence(timeout: 5))
        capture("second-set")
        button("Finish set").tap()
        app.navigationBars.buttons.firstMatch.tap()
        capture("workout-form")
        app.swipeUp()
        button("Save").tap()
        XCTAssertTrue(app.staticTexts["Workout saved successfully"].waitForExistence(timeout: 5))
        capture("saved")
    }

    func testWorkoutsAtLargestAccessibilitySize() {
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let title = app.scrollViews.firstMatch.staticTexts["Workouts"].firstMatch
        let create = button("New Workout")
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertTrue(create.isHittable)
        XCTAssertGreaterThanOrEqual(create.frame.minY, title.frame.maxY)
        let total = app.scrollViews.firstMatch.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Total Workouts'")).firstMatch
        let week = app.scrollViews.firstMatch.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'This Week'")).firstMatch
        XCTAssertTrue(total.waitForExistence(timeout: 5))
        XCTAssertTrue(week.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(week.frame.minY, total.frame.maxY)
        capture("workouts-largest-text")
    }

    func testCustomExerciseFromSearch() {
        button("Exercises").tap()
        let name = "Floor Press"
        let search = app.textFields["Search exercises"].firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText(name)
        button("New Exercise").tap()
        XCTAssertTrue(app.staticTexts["Sample catalog"].waitForExistence(timeout: 5))
        let add = button("Add custom “\(name)”")
        capture("add-custom-exercise")
        add.tap()
        XCTAssertTrue(button("Add another").exists)
        XCTAssertEqual(search.value as? String, name)
        XCTAssertTrue(button(name).exists)
        capture("saved-custom-exercise")
        button("Add another").tap()
        XCTAssertTrue(app.staticTexts["Type a custom name or choose from the catalog."].waitForExistence(timeout: 5))
        let input = app.textFields["Name, equipment or muscle"].firstMatch
        input.tap()
        input.typeText("bench press")
        XCTAssertTrue(button("Open Bench Press").exists)
        XCTAssertFalse(app.buttons["Add custom “bench press”"].exists)
    }

    func testCatalogExerciseFromMuscleSearch() {
        button("Exercises").tap()
        let search = app.textFields["Search exercises"].firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("biceps")
        button("New Exercise").tap()
        XCTAssertTrue(app.staticTexts["Sample catalog"].waitForExistence(timeout: 5))
        button("Barbell Curl").tap()
        XCTAssertTrue(app.staticTexts["Primary: biceps"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Secondary: forearms"].exists)
        capture("add-catalog-exercise")
        button("Choose Barbell Curl").tap()
        XCTAssertTrue(button("Add another").exists)
        XCTAssertTrue(button("Barbell Curl").exists)
        XCTAssertFalse(app.buttons["Clear search"].exists)
        capture("saved-catalog-exercise")
    }

    func testEveryScreenOpens() {
        capture("workouts")
        let workout = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'Lower Body'")).firstMatch
        XCTAssertTrue(workout.waitForExistence(timeout: 5))
        workout.tap()
        XCTAssertTrue(button("Repeat").waitForExistence(timeout: 5))
        capture("workout-detail")
        button("Edit").tap()
        XCTAssertTrue(app.staticTexts["Edit Training"].waitForExistence(timeout: 5))
        capture("workout-edit")
        button("Cancel").tap()

        button("Exercises").tap()
        capture("exercises")
        app.buttons["Bench Press"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Total Sets"].waitForExistence(timeout: 5))
        capture("exercise-detail")
        app.swipeUp()
        capture("exercise-progress")

        button("Analytics").tap()
        XCTAssertTrue(app.staticTexts["Activity"].waitForExistence(timeout: 5))
        capture("analytics")
        app.swipeUp()
        capture("analytics-charts")

        button("AI Chat").tap()
        capture("chat")
        button("Account").tap()
        capture("account")
        button("Rest alerts and sounds").tap()
        XCTAssertTrue(app.staticTexts["When rest ends"].waitForExistence(timeout: 5))
        capture("alerts")
        app.swipeUp()
        capture("alerts-more")
        app.navigationBars.buttons.firstMatch.tap()
        button("Sign in").tap()
        XCTAssertTrue(app.staticTexts["Lift. Log. Rest."].waitForExistence(timeout: 5))
        capture("welcome")
    }

    private func openBenchPress() {
        button("New Workout").tap()
        button("Add Exercise").tap()
        let bench = app.buttons["Bench Press"].firstMatch
        XCTAssertTrue(bench.waitForExistence(timeout: 5))
        capture("choose-exercise")
        bench.tap()
        XCTAssertTrue(app.staticTexts["Today's Sets"].waitForExistence(timeout: 5))
    }

    private func lockAndWake() {
        XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        Thread.sleep(forTimeInterval: 2)
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 2)
    }

    private func allowNotifications() {
        let allow = springboard.buttons["Allow"]
        if allow.waitForExistence(timeout: 5) { allow.tap() }
    }

    private func notification(_ title: String) -> XCUIElement {
        springboard.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    }

    private func button(_ label: String) -> XCUIElement {
        let match = app.buttons[label].firstMatch
        _ = match.waitForExistence(timeout: 5)
        return match
    }

    private func capture(_ name: String) {
        // Let the last push or sheet settle.
        Thread.sleep(forTimeInterval: 0.6)
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
