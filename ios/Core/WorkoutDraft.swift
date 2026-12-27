import Foundation

struct DateIntent: Codable, Equatable, Hashable, Sendable {
    enum Kind: String, Codable, Sendable { case calendar, instant }
    var kind: Kind
    /// yyyy-MM-dd, for calendar dates only.
    var date: String?

    static let instant = DateIntent(kind: .instant)
}

/// The workout being logged. It is saved to disk after every change, so a set
/// started from the Lock Screen is as durable as one started in the app.
struct WorkoutDraft: Codable, Equatable, Sendable {
    enum Source: Codable, Equatable, Hashable, Sendable {
        case manual
        /// A suggestion sent by a connected assistant.
        case assistant(id: String)
        /// A workout generated in AI Chat, logged through its conversation.
        case chat(conversation: Int, run: Int?)
    }

    struct NextEffort: Codable, Equatable, Sendable {
        var exercise: UUID
        var effort: Effort
    }

    var id = UUID()
    var source = Source.manual
    var date: Date
    var dateIntent: DateIntent? = .instant
    var notes = ""
    var focus = ""
    var exercises: [WorkoutExercise] = []
    var clock: WorkoutClock?
    /// The exercise last opened. Lock Screen buttons continue with this one.
    var current: UUID?
    /// An edit to the coming set that has not been started yet.
    var nextEffort: NextEffort?
    var restTargets: [UUID: Int] = [:]

    init(date: Date = .now, source: Source = .manual) {
        self.date = date
        self.source = source
    }

    var isGenerated: Bool { source != .manual }
    var hasTimedSets: Bool { exercises.contains { $0.sets.contains { $0.timing != nil } } }
    var hasContent: Bool { clock != nil || !exercises.isEmpty || !notes.isEmpty || !focus.isEmpty }

    var title: String {
        if !focus.trimmed.isEmpty { return focus.trimmed }
        return exercises.first?.name ?? "Workout"
    }

    func exercise(_ id: UUID?) -> WorkoutExercise? { exercises.first { $0.id == id } }

    // MARK: Coming set

    struct Upcoming: Equatable, Sendable {
        var exercise: UUID
        var name: String
        var index: Int
        /// Whether the set was already in the plan, rather than an extra one.
        var isPlanned: Bool
        var setCount: Int
        var effort: Effort

        var label: String { isPlanned ? "Set \(index + 1) of \(setCount)" : "Set \(index + 1)" }
    }

    /// The set that starts next on one exercise.
    func upcoming(for id: UUID) -> Upcoming? {
        guard let exercise = exercise(id) else { return nil }
        if let active = clock?.active, active.exercise == id {
            return Upcoming(
                exercise: id, name: exercise.name, index: active.index,
                isPlanned: active.index < exercise.sets.count, setCount: exercise.sets.count, effort: active.effort
            )
        }
        if let index = exercise.sets.firstIndex(where: { $0.timing == nil }) {
            return Upcoming(
                exercise: id, name: exercise.name, index: index, isPlanned: true,
                setCount: exercise.sets.count, effort: Effort(exercise.sets[index])
            )
        }
        let edited = nextEffort.flatMap { $0.exercise == id ? $0.effort : nil }
        return Upcoming(
            exercise: id, name: exercise.name, index: exercise.sets.count, isPlanned: false,
            setCount: exercise.sets.count,
            effort: edited ?? Effort(following: exercise.sets.last, named: exercise.name)
        )
    }

    /// The set a Lock Screen or notification button starts. A finished exercise
    /// in a planned workout moves on to the next one that still has sets.
    var upcoming: Upcoming? {
        let here = current ?? clock?.rest?.exercise
        guard let position = exercises.firstIndex(where: { $0.id == here }) ?? exercises.indices.first,
              let next = upcoming(for: exercises[position].id) else { return nil }
        if next.isPlanned || nextEffort?.exercise == next.exercise { return next }
        let following = exercises[(position + 1)...] + exercises[..<position]
        return following.lazy.compactMap { upcoming(for: $0.id) }.first { $0.isPlanned } ?? next
    }

    func restTarget(for id: UUID, default fallback: Int) -> Int {
        if let active = clock?.active, active.exercise == id { return active.restTarget }
        return restTargets[id]
            ?? exercise(id)?.sets.last { $0.timing != nil }?.timing?.restTargetSeconds
            ?? fallback
    }

    /// Also moves a rest already running after this exercise.
    mutating func setRestTarget(_ seconds: Int, for id: UUID) {
        restTargets[id] = seconds
        if var active = clock?.active, active.exercise == id {
            active.restTarget = seconds
            clock?.phase = .active(active)
        } else if var rest = clock?.rest, rest.exercise == id {
            rest.target = seconds
            clock?.phase = .rest(rest)
        }
    }

    mutating func setEffort(_ effort: Effort, for id: UUID) {
        if var active = clock?.active, active.exercise == id {
            active.effort = effort
            clock?.phase = .active(active)
        } else {
            nextEffort = NextEffort(exercise: id, effort: effort)
        }
    }

    // MARK: Transitions

    func exceedsTimeLimit(at now: Date) -> Bool {
        (clock?.elapsed(at: now) ?? 0) > Double(maximumSeconds)
    }

    func canStart(at now: Date) -> Bool {
        clock?.active == nil && clock?.isPaused != true && !exceedsTimeLimit(at: now)
    }

    @discardableResult
    mutating func start(_ set: Upcoming, restTarget: Int, leadIn: Int = 0, at now: Date) -> Bool {
        guard canStart(at: now), set.effort.isComplete else { return false }
        var clock = clock ?? WorkoutClock(origin: now)
        let elapsed = clock.elapsed(at: now)
        clock.phase = .active(.init(
            exercise: set.exercise, index: set.index,
            start: elapsed + Double(set.effort.kind == .carry ? leadIn : 0),
            effort: set.effort, restTarget: restTarget, previous: clock.rest
        ))
        self.clock = clock
        current = set.exercise
        return true
    }

    /// Records the active set and starts its rest.
    @discardableResult
    mutating func finish(at now: Date) -> Bool {
        guard var clock, !clock.isPaused, let active = clock.active,
              let position = exercises.firstIndex(where: { $0.id == active.exercise }),
              active.index <= exercises[position].sets.count else { return false }
        let end = clock.elapsed(at: now)
        // During a lead-in nothing has been lifted yet, so there is nothing to record.
        guard end >= active.start, end <= Double(maximumSeconds) else { return false }
        if let previous = active.previous {
            recordRest(previous, until: active.start)
        }
        let result = active.effort.measured(
            seconds: max(1, Int((end - active.start).rounded())), restTarget: active.restTarget
        )
        if active.index < exercises[position].sets.count {
            exercises[position].sets[active.index] = result
        } else {
            exercises[position].sets.append(result)
        }
        clock.phase = .rest(.init(
            exercise: active.exercise, index: active.index, end: end, target: active.restTarget
        ))
        self.clock = clock
        nextEffort = nil
        return true
    }

    /// Actual rest runs until the next start, even past the target or into
    /// another exercise. The final set's rest stays unknown.
    private mutating func recordRest(_ rest: WorkoutClock.Rest, until start: Double) {
        guard let position = exercises.firstIndex(where: { $0.id == rest.exercise }),
              exercises[position].sets.indices.contains(rest.index),
              exercises[position].sets[rest.index].timing?.restSeconds == nil else { return }
        exercises[position].sets[rest.index].timing?.restSeconds = max(0, Int((start - rest.end).rounded()))
    }

    mutating func cancelSet() {
        guard let active = clock?.active else { return }
        clock?.phase = active.previous.map(WorkoutClock.Phase.rest) ?? .ready
    }

    /// Adding time to an overdue rest counts from now, not from the old target.
    mutating func adjustRest(by seconds: Int, at now: Date) {
        guard let clock, !clock.isPaused, var rest = clock.rest else { return }
        let rested = Int((clock.elapsed(at: now) - rest.end).rounded(.up))
        let base = seconds > 0 ? max(rest.target, rested) : rest.target
        rest.target = min(max(base + seconds, 0), maximumRestTarget)
        self.clock?.phase = .rest(rest)
    }

    // MARK: Editing

    mutating func removeSet(_ index: Int, from id: UUID) {
        guard let position = exercises.firstIndex(where: { $0.id == id }),
              exercises[position].sets.indices.contains(index), clock?.active == nil else { return }
        exercises[position].sets.remove(at: index)
        guard var rest = clock?.rest, rest.exercise == id, index <= rest.index else { return }
        if index == rest.index {
            clock?.phase = .ready
        } else {
            rest.index -= 1
            clock?.phase = .rest(rest)
        }
    }

    mutating func removeExercise(_ id: UUID) {
        guard clock?.active == nil else { return }
        exercises.removeAll { $0.id == id }
        restTargets[id] = nil
        if current == id { current = nil }
        if nextEffort?.exercise == id { nextEffort = nil }
        if clock?.rest?.exercise == id { clock?.phase = .ready }
    }

    // MARK: Saving

    /// Why this workout can't be saved yet, in the web app's words.
    func saveError(at now: Date) -> String? {
        if clock?.active != nil { return "Finish or cancel the active set before saving." }
        if exceedsTimeLimit(at: now) {
            return "Pause and correct the workout time before saving. The maximum is seven days."
        }
        return workoutError(exercises: exercises, notes: notes, focus: focus)
    }

    // A changed retry must still identify the original draft. Assistant and
    // chat drafts already have server identities of their own.
    var saveKey: UUID? { source == .manual ? id : nil }

    mutating func pauseForSave(at now: Date) {
        if clock?.isPaused == false { clock?.togglePause(at: now) }
    }

    func request(at now: Date, expectedVersion: Int? = nil) -> WorkoutRequest {
        var request = WorkoutRequest(
            date: date, dateIntent: dateIntent, notes: notes, focus: focus, exercises: exercises
        )
        request.expectedVersion = expectedVersion
        if let clock { request.durationSeconds = max(1, Int(clock.elapsed(at: now).rounded())) }
        if case .assistant(let id) = source { request.assistantDraftID = id }
        return request
    }
}

let workoutTextLimit = 256

func workoutError(exercises: [WorkoutExercise], notes: String, focus: String) -> String? {
    if exercises.isEmpty { return "Add an exercise and a set to save this workout." }
    if let empty = exercises.first(where: { $0.sets.isEmpty }) {
        return "Add a set to \(empty.name) or remove it before saving."
    }
    // The server counts Unicode code points, not graphemes.
    let texts = [(notes.trimmed, "Notes"), (focus.trimmed, "Workout focus")]
        + exercises.map { ($0.name, "Exercise name") }
    return texts.first { $0.0.unicodeScalars.count > workoutTextLimit }
        .map { "\($0.1) must be \(workoutTextLimit) characters or less." }
}

/// The body for creating or updating a workout. The API rejects unknown fields.
struct WorkoutRequest: Encodable, Equatable, Sendable {
    var expectedVersion: Int?
    var assistantDraftID: String?
    var date: String
    var dateIntent: DateIntent?
    var durationSeconds: Int?
    var exercises: [WorkoutExercise]
    var notes: String?
    var workoutFocus: String?

    init(date: Date, dateIntent: DateIntent?, notes: String, focus: String, exercises: [WorkoutExercise]) {
        self.date = apiTimestamp(date)
        self.dateIntent = dateIntent
        self.exercises = exercises
        self.notes = notes.trimmed.nonEmpty
        workoutFocus = focus.trimmed.nonEmpty
    }

    private enum Keys: String, CodingKey {
        case expectedVersion, assistantDraftId, date, dateIntent, durationSeconds, exercises, notes, workoutFocus
    }

    private struct Exercise: Encodable {
        let name: String
        let catalog_id: String?
        let sets: [WorkoutSet]
    }

    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: Keys.self)
        try values.encodeIfPresent(expectedVersion, forKey: .expectedVersion)
        try values.encodeIfPresent(assistantDraftID, forKey: .assistantDraftId)
        try values.encode(date, forKey: .date)
        try values.encodeIfPresent(dateIntent, forKey: .dateIntent)
        try values.encodeIfPresent(durationSeconds, forKey: .durationSeconds)
        try values.encode(
            exercises.map { Exercise(name: $0.name, catalog_id: $0.catalogID, sets: $0.sets) }, forKey: .exercises
        )
        try values.encodeIfPresent(notes, forKey: .notes)
        try values.encodeIfPresent(workoutFocus, forKey: .workoutFocus)
    }
}
