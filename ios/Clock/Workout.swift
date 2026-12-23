import Foundation

struct Plan: Codable, Equatable {
    var exercise = "Bench Press"
    var pounds = 185
    var reps = 8
    var sets = 4
    var restSeconds = 10

    var prescription: String {
        pounds == 0 ? "\(reps) reps" : "\(pounds) lb × \(reps) reps"
    }
}

struct Workout: Codable {
    enum Phase: Codable, Equatable {
        case ready
        case working(started: Date)
        case resting(started: Date, deadline: Date)
        case complete
    }

    struct Measurement: Codable, Equatable {
        let work: Int
        var rest: Int?
    }

    let plan: Plan
    private(set) var phase: Phase = .ready
    private(set) var completed: [Measurement] = []
    // The notification, Live Activity and app all address the same single-use transition.
    private(set) var token = UUID().uuidString

    init(plan: Plan = Plan()) {
        self.plan = plan
    }

    var setNumber: Int { min(completed.count + 1, plan.sets) }

    var inProgress: Bool { phase != .ready && phase != .complete }

    @discardableResult
    mutating func advance(token: String, at now: Date) -> Bool {
        guard token == self.token else { return false }
        switch phase {
        case .ready:
            phase = .working(started: now)
        case .working(let started):
            completed.append(Measurement(work: max(1, Int(now.timeIntervalSince(started).rounded()))))
            phase = completed.count == plan.sets
                ? .complete
                : .resting(started: now, deadline: now.addingTimeInterval(Double(plan.restSeconds)))
        case .resting(let started, _):
            // The deadline is only a cue. Even long after it expires the next tap starts work.
            completed[completed.count - 1].rest = max(0, Int(now.timeIntervalSince(started).rounded()))
            phase = .working(started: now)
        case .complete:
            return false
        }
        self.token = UUID().uuidString
        return true
    }
}
