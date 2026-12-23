import ActivityKit
import AppIntents
import Foundation

struct SetActivity: ActivityAttributes {
    let exercise: String
    let prescription: String
    let setCount: Int

    struct ContentState: Codable, Hashable {
        let setNumber: Int
        let started: Date
        let restDeadline: Date?
        let token: String

        var working: Bool { restDeadline == nil }
    }
}

// LiveActivityIntent runs in the app process, including when iOS launches it in
// the background. The extension only renders the snapshot and describes the button.
struct AdvanceSetIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Start or finish set"
    static var openAppWhenRun = false

    @Parameter(title: "Current timer")
    var token: String

    init() {}

    init(token: String) {
        self.token = token
    }

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await WorkoutSession.shared.advance(token: token)
        #endif
        return .result()
    }
}
