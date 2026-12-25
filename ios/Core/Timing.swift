import Foundation

/// The longest workout, set or rest the API accepts: seven days.
let maximumSeconds = 604_800
let maximumRestTarget = 3_600

/// Measurements attached to one completed effort, exactly as the API stores them.
struct SetTiming: Codable, Equatable, Sendable {
    enum Kind: String, Codable, CaseIterable, Sendable { case lift, carry, cardio }

    var kind: Kind
    var seconds: Int
    /// Unknown until the following effort starts.
    var restSeconds: Int?
    var restTargetSeconds: Int
    var poundsPerHand: Double?
    var distanceMeters: Double?
    var speedMph: Double?
    var gradePercent: Double?

    var measurement: String {
        Effort(
            kind: kind, poundsPerHand: poundsPerHand, distanceMeters: distanceMeters,
            speedMph: speedMph, gradePercent: gradePercent
        ).measurement
    }

    var workLabel: String {
        let work = "\(clockText(Double(seconds))) work"
        return kind == .lift ? work : "\(measurement) · \(work)"
    }
}

enum SetType: String, Codable, Sendable { case warmup, working, timed }

struct WorkoutSet: Codable, Equatable, Sendable {
    var reps: Int
    var setType: SetType
    var weight: Double?
    var timing: SetTiming?

    var volume: Double { (weight ?? 0) * Double(reps) }
}

struct WorkoutExercise: Codable, Equatable, Sendable, Identifiable {
    /// Local identity for ordering and list diffing. The API never sees it.
    var id = UUID()
    var name: String
    var catalogID: String?
    var sets: [WorkoutSet] = []

    var volume: Double { sets.reduce(0) { $0 + $1.volume } }
    var workSeconds: Int { sets.reduce(0) { $0 + ($1.timing?.seconds ?? 0) } }
}

/// What the lifter is about to do, or is doing now.
struct Effort: Codable, Equatable, Sendable {
    var kind: SetTiming.Kind = .lift
    var weight: Double?
    var reps = 0
    var warmup = false
    var carryTarget: Int?
    var poundsPerHand: Double?
    var distanceMeters: Double?
    var speedMph: Double?
    var gradePercent: Double?

    var isComplete: Bool {
        switch kind {
        case .lift: reps > 0
        case .carry: (poundsPerHand ?? 0) > 0
        case .cardio: true
        }
    }

    /// "set" or "interval", matching the words the web app uses.
    var noun: String { kind == .cardio ? "interval" : "set" }

    var measurement: String {
        switch kind {
        case .lift:
            return "Lift"
        case .carry:
            let load = "\(weightText(poundsPerHand)) lb/hand"
            return distanceMeters.map { "\(load) · \(weightText($0)) m" } ?? load
        case .cardio:
            let parts = [
                speedMph.map { "\(weightText($0)) mph" },
                gradePercent.map { "\(weightText($0))% grade" },
                distanceMeters.map { "\(weightText($0)) m" }
            ].compactMap { $0 }
            return parts.isEmpty ? "Cardio" : parts.joined(separator: " · ")
        }
    }

    var summary: String {
        switch kind {
        case .lift:
            let load = weight.map { "\(weightText($0)) lb × " } ?? ""
            return load + (reps > 0 ? "\(reps) reps" : "Set reps")
        case .carry where !isComplete:
            return "Set load per hand"
        default:
            return measurement
        }
    }

    var untimedSet: WorkoutSet {
        WorkoutSet(reps: reps, setType: warmup ? .warmup : .working, weight: weight)
    }

    func measured(seconds: Int, restTarget: Int, rest: Int? = nil) -> WorkoutSet {
        var timing = SetTiming(
            kind: kind, seconds: seconds, restSeconds: rest,
            restTargetSeconds: min(max(restTarget, 1), maximumRestTarget)
        )
        // Only send the measurements the API accepts for this kind of effort.
        switch kind {
        case .lift:
            var set = untimedSet
            set.timing = timing
            return set
        case .carry:
            timing.poundsPerHand = poundsPerHand
            timing.distanceMeters = distanceMeters
        case .cardio:
            timing.distanceMeters = distanceMeters
            timing.speedMph = speedMph
            timing.gradePercent = gradePercent
        }
        return WorkoutSet(reps: 0, setType: .timed, timing: timing)
    }

    init(
        kind: SetTiming.Kind = .lift, weight: Double? = nil, reps: Int = 0, warmup: Bool = false,
        carryTarget: Int? = nil, poundsPerHand: Double? = nil, distanceMeters: Double? = nil,
        speedMph: Double? = nil, gradePercent: Double? = nil
    ) {
        self.kind = kind
        self.weight = weight
        self.reps = reps
        self.warmup = warmup
        self.carryTarget = carryTarget
        self.poundsPerHand = poundsPerHand
        self.distanceMeters = distanceMeters
        self.speedMph = speedMph
        self.gradePercent = gradePercent
    }

    /// The effort recorded by an existing set.
    init(_ set: WorkoutSet) {
        self.init(following: set, named: "")
        warmup = set.setType == .warmup
    }

    /// The most likely next effort for an exercise, given its last set.
    init(following last: WorkoutSet?, named name: String) {
        let timing = last?.timing
        self.init(
            kind: timing?.kind ?? (last == nil ? Self.inferredKind(name) : .lift),
            weight: last?.weight, reps: last?.reps ?? 0,
            poundsPerHand: timing?.poundsPerHand, distanceMeters: timing?.distanceMeters,
            speedMph: timing?.speedMph, gradePercent: timing?.gradePercent
        )
    }

    private static func inferredKind(_ name: String) -> SetTiming.Kind {
        let name = name.lowercased()
        let carries = ["farmer", "loaded carry", "suitcase carry"]
        let cardio = ["treadmill", "cardio", "cycling", "running", "stationary bike", "elliptical", "stairmaster"]
        if carries.contains(where: name.contains) { return .carry }
        return cardio.contains(where: name.contains) ? .cardio : .lift
    }
}

/// One clock for the whole workout. Everything is measured from `origin`, so
/// suspension, relaunch and lock screen actions never need a running timer.
struct WorkoutClock: Codable, Equatable, Sendable {
    struct Active: Codable, Equatable, Sendable {
        var exercise: UUID
        var index: Int
        /// Elapsed workout seconds. Later than now during a carry's lead-in.
        var start: Double
        var effort: Effort
        var restTarget: Int
        /// The rest this set interrupted, restored if the set is cancelled.
        var previous: Rest?
    }

    struct Rest: Codable, Equatable, Sendable {
        var exercise: UUID
        var index: Int
        /// Elapsed workout seconds when the set finished.
        var end: Double
        var target: Int
    }

    enum Phase: Codable, Equatable, Sendable {
        case ready
        case active(Active)
        case rest(Rest)
    }

    var origin: Date
    var pausedAt: Date?
    var phase: Phase = .ready {
        didSet { if !phase.isSameStep(as: oldValue) { token = UUID().uuidString } }
    }
    /// Names the current step. Buttons on the Lock Screen and in notifications
    /// carry it, so a stale or repeated tap can never act on a later step.
    private(set) var token = UUID().uuidString

    init(origin: Date) { self.origin = origin }

    var isPaused: Bool { pausedAt != nil }

    var active: Active? {
        if case .active(let active) = phase { active } else { nil }
    }

    var rest: Rest? {
        if case .rest(let rest) = phase { rest } else { nil }
    }

    func elapsed(at now: Date) -> Double {
        max(0, (pausedAt ?? now).timeIntervalSince(origin))
    }

    /// The wall-clock moment for an elapsed time, valid while the clock runs.
    func date(_ elapsed: Double) -> Date { origin.addingTimeInterval(elapsed) }

    mutating func togglePause(at now: Date) {
        if let pausedAt {
            origin += now.timeIntervalSince(pausedAt)
            self.pausedAt = nil
        } else {
            pausedAt = now
        }
    }

    /// Corrects a paused clock without changing how much rest has been taken.
    mutating func setElapsed(_ seconds: Double) {
        guard let pausedAt else { return }
        let change = seconds - elapsed(at: pausedAt)
        origin = pausedAt.addingTimeInterval(-seconds)
        if var rest {
            rest.end = max(0, rest.end + change)
            phase = .rest(rest)
        }
    }
}

private extension WorkoutClock.Phase {
    /// Editing an effort or stretching a rest keeps the same step.
    func isSameStep(as other: Self) -> Bool {
        switch (self, other) {
        case (.ready, .ready): true
        case let (.active(a), .active(b)): a.exercise == b.exercise && a.index == b.index && a.start == b.start
        case let (.rest(a), .rest(b)): a.exercise == b.exercise && a.index == b.index
        default: false
        }
    }
}
