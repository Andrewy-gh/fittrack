import ActivityKit
import AppIntents
import Foundation

struct SetActivity: ActivityAttributes {
    let workoutStarted: Date

    struct ContentState: Codable, Hashable {
        enum Phase: Codable, Hashable {
            case working(since: Date, target: Date?)
            /// `target` is when rest ends. iOS counts down and then up on its own.
            case resting(since: Date, target: Date)
            case paused(resting: Bool)
        }

        let phase: Phase
        /// The set in progress, or the one that starts next.
        let exercise: String
        let set: String
        let effort: String
        let noun: String
        let canStart: Bool
        let token: String
        /// Seconds the outer buttons add or remove.
        let step: Int
    }
}

// Live Activity intents run in the app's process, even when iOS has to launch it
// in the background. The extension only draws the buttons.

struct AdvanceSetIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Start or finish set"
    static let isDiscoverable = false

    @Parameter(title: "Timer step") var token: String

    init() {}
    init(token: String) { self.token = token }

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await WorkoutSession.shared.advance(token: token)
        #endif
        return .result()
    }
}

struct AdjustRestIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Adjust rest"
    static let isDiscoverable = false

    @Parameter(title: "Timer step") var token: String
    @Parameter(title: "Seconds") var seconds: Int

    init() {}
    init(token: String, seconds: Int) {
        self.token = token
        self.seconds = seconds
    }

    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        await WorkoutSession.shared.adjustRest(by: seconds, token: token)
        #endif
        return .result()
    }
}
