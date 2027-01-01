import Foundation

// Responses from the FitTrack API. Property names follow Swift; the coding keys
// record the API's mix of snake and camel case.

struct WorkoutSummary: Decodable, Equatable, Identifiable, Hashable, Sendable {
    let id: Int
    let date: Date
    var dateIntent: DateIntent?
    var notes: String?
    var focus: String?
    var durationSeconds: Int?
    /// The assistant suggestion this workout was logged from.
    var assistantDraftId: String?

    enum CodingKeys: String, CodingKey {
        case id, date, dateIntent, notes, durationSeconds, assistantDraftId
        case focus = "workout_focus"
    }
}

/// One logged set, as returned by the workout, exercise and recent-set routes.
struct LoggedSet: Decodable, Equatable, Identifiable, Sendable {
    let id: Int
    let workoutID: Int
    let workoutDate: Date
    var dateIntent: DateIntent?
    var focus: String?
    var notes: String?
    var exerciseID: Int?
    var exerciseName: String?
    var exerciseOrder: Int?
    var setOrder: Int?
    let reps: Int
    let setType: SetType
    var weight: Double?
    var timing: SetTiming?
    var recordedVolume: Double?

    var volume: Double { recordedVolume ?? (weight ?? 0) * Double(reps) }

    enum CodingKeys: String, CodingKey {
        case id = "set_id"
        case workoutID = "workout_id"
        case workoutDate = "workout_date"
        case dateIntent
        case focus = "workout_focus"
        case notes = "workout_notes"
        case exerciseID = "exercise_id"
        case exerciseName = "exercise_name"
        case exerciseOrder = "exercise_order"
        case setOrder = "set_order"
        case reps
        case setType = "set_type"
        case weight, timing
        case recordedVolume = "volume"
    }
}

struct WorkoutDetail: Decodable, Equatable, Sendable {
    struct Header: Decodable, Equatable, Sendable {
        let id: Int
        /// Kept verbatim so an edit that leaves the date alone sends it back unchanged.
        let date: String
        var notes: String?
        var focus: String?

        enum CodingKeys: String, CodingKey {
            case id, date, notes
            case focus = "workout_focus"
        }
    }

    var version: Int?
    let sets: [LoggedSet]
    var summary: Header?
    var dateIntent: DateIntent?
    var durationSeconds: Int?

    struct Group: Equatable, Identifiable, Sendable {
        let id: Int
        let name: String
        var sets: [LoggedSet]
    }

    /// Sets grouped by exercise in the order they were performed.
    var exercises: [Group] {
        func order(_ set: LoggedSet) -> (Int, Int, Int, Int) {
            (set.exerciseOrder ?? .max, set.exerciseID ?? 0, set.setOrder ?? .max, set.id)
        }
        var groups: [Group] = []
        for set in sets.sorted(by: { order($0) < order($1) }) {
            let id = set.exerciseID ?? 0
            if let index = groups.firstIndex(where: { $0.id == id }) {
                groups[index].sets.append(set)
            } else {
                groups.append(Group(id: id, name: set.exerciseName ?? "Exercise", sets: [set]))
            }
        }
        return groups
    }

    /// A new workout with the same plan. Timed efforts are results, so they are
    /// never carried forward as completed sets.
    func repeated(on now: Date) -> WorkoutDraft {
        var draft = WorkoutDraft(date: now)
        draft.focus = summary?.focus ?? sets.first?.focus ?? ""
        draft.exercises = exercises.map { group in
            WorkoutExercise(name: group.name, sets: group.sets.filter { $0.setType != .timed }.map {
                WorkoutSet(reps: $0.reps, setType: $0.setType, weight: $0.weight)
            })
        }
        return draft
    }
}

struct ExerciseSummary: Decodable, Equatable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    var catalogID: String?

    enum CodingKeys: String, CodingKey {
        case id, name
        case catalogID = "catalog_id"
    }
}

struct ExerciseAddition {
    let name: String
    let catalog: CatalogEntry?

    init(_ name: String, catalog: CatalogEntry? = nil) {
        self.name = name.trimmed
        self.catalog = catalog
    }

    func existing(in exercises: [ExerciseSummary]) -> ExerciseSummary? {
        if let catalog, let linked = exercises.first(where: { $0.catalogID == catalog.id }) {
            return linked
        }
        return exercises.first { $0.name.trimmed.caseInsensitiveCompare(name) == .orderedSame }
    }

    static func visibleSearch(_ search: String, afterSaving name: String) -> String {
        search.trimmed.isEmpty || name.localizedCaseInsensitiveContains(search.trimmed) ? search : ""
    }
}

struct CatalogEntry: Decodable, Equatable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let equipment: String
    var primaryMuscles: [String] = []
    var secondaryMuscles: [String] = []
}

struct ExerciseDetail: Decodable, Equatable, Sendable {
    struct Info: Decodable, Equatable, Sendable {
        let id: Int
        let name: String
        var bestE1RM: Double?
        var historical1RM: Double?
        var historicalUpdatedAt: Date?
        var historicalWorkoutID: Int?
        var catalog: CatalogEntry?
        var muscles: ExerciseMuscles?

        enum CodingKeys: String, CodingKey {
            case id, name, catalog, muscles
            case bestE1RM = "best_e1rm"
            case historical1RM = "historical_1rm"
            case historicalUpdatedAt = "historical_1rm_updated_at"
            case historicalWorkoutID = "historical_1rm_source_workout_id"
        }
    }

    var exercise: Info
    let sets: [LoggedSet]
}

struct MetricsHistory: Decodable, Equatable, Sendable {
    struct Point: Decodable, Equatable, Sendable {
        var date: String?
        var workoutID: Int?
        var bestE1RM: Double?
        var averageE1RM: Double?
        var averageIntensity: Double?
        var bestIntensity: Double?
        var volume: Double?

        enum CodingKeys: String, CodingKey {
            case date
            case workoutID = "workout_id"
            case bestE1RM = "session_best_e1rm"
            case averageE1RM = "session_avg_e1rm"
            case averageIntensity = "session_avg_intensity"
            case bestIntensity = "session_best_intensity"
            case volume = "total_volume_working"
        }
    }

    var points: [Point]?
}

struct ContributionData: Decodable, Equatable, Sendable {
    struct Workout: Decodable, Equatable, Hashable, Sendable {
        var id: Int?
        var time: String?
        var focus: String?
        var volume: Double?
        var dateIntent: DateIntent?
    }

    struct Day: Decodable, Equatable, Sendable {
        var date: String?
        /// Working sets, not workouts.
        var count: Int?
        var level: Int?
        var workouts: [Workout]?
    }

    var days: [Day]?
}

struct NewWorkoutContext: Decodable, Equatable, Sendable {
    struct Note: Decodable, Equatable, Sendable {
        let workoutId: Int
        let date: Date
        var dateIntent: DateIntent?
        let note: String
    }

    var latestWorkoutNote: Note?
}

/// A goal for one exercise. Every field but the numbers comes from the server.
struct ExerciseTarget: Codable, Equatable, Sendable {
    var exerciseId: Int?
    var name: String?
    var weight: Double?
    var unit: String?
    var reps: Int?
    var frequency: Int?
    var version: Int?

    var summary: String? {
        [
            weight.map { "\(weightText($0)) \(unit ?? "lb")" },
            reps.map { "\($0) reps" },
            frequency.map { "\($0)x / week" }
        ].compactMap { $0 }.joined(separator: " • ").nonEmpty
    }
}

struct AssistantDraft: Decodable, Equatable, Identifiable, Sendable {
    struct Proposal: Decodable, Equatable, Sendable {
        struct Exercise: Decodable, Equatable, Sendable {
            struct Set: Decodable, Equatable, Sendable {
                let reps: Int
                var setType: SetType?
                var weightLb: Double?
            }

            let name: String
            let sets: [Set]
        }

        let focus: String
        var notes: String?
        let exercises: [Exercise]
    }

    let id: String
    let client: String
    let createdAt: Date
    let proposal: Proposal

    var setCount: Int { proposal.exercises.reduce(0) { $0 + $1.sets.count } }

    func workout(on now: Date) -> WorkoutDraft {
        var draft = WorkoutDraft(date: now, source: .assistant(id: id))
        draft.focus = proposal.focus
        draft.notes = proposal.notes ?? ""
        draft.exercises = proposal.exercises.map { exercise in
            WorkoutExercise(name: exercise.name, sets: exercise.sets.map {
                WorkoutSet(reps: $0.reps, setType: $0.setType ?? .working, weight: $0.weightLb)
            })
        }
        return draft
    }
}

struct AssistantConnections: Decodable, Equatable, Sendable {
    struct Connection: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        var client: String?
        var scope: String?
        let permissionVersion: Int
        var canManage: Bool?
        var pending: Bool?
        var expires: Date?
        var lastUsed: Date?
    }

    var clients: [String: String]?
    var connections: [Connection]?
    var endpoint: String?
}

struct TrainingProfile: Codable, Equatable, Sendable {
    var goals: [String] = []
    var primaryGoal: String?
    var experienceLevel: String?
    var sessionMinutes: Int?
    var location: String?
    var equipment: [String] = []
    var avoidedExercises: [String] = []
    /// Nil means never asked. An empty list means the lifter reported none.
    var movementLimitations: [String]?

    enum CodingKeys: String, CodingKey {
        case goals
        case primaryGoal = "primary_goal"
        case experienceLevel = "experience_level"
        case sessionMinutes = "preferred_session_duration_minutes"
        case location = "usual_training_location"
        case equipment = "available_equipment"
        case avoidedExercises = "avoided_exercises"
        case movementLimitations = "movement_limitations"
    }

    init() {}

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        goals = try values.decodeIfPresent([String].self, forKey: .goals) ?? []
        primaryGoal = try values.decodeIfPresent(String.self, forKey: .primaryGoal)
        experienceLevel = try values.decodeIfPresent(String.self, forKey: .experienceLevel)
        sessionMinutes = try values.decodeIfPresent(Int.self, forKey: .sessionMinutes)
        location = try values.decodeIfPresent(String.self, forKey: .location)
        equipment = try values.decodeIfPresent([String].self, forKey: .equipment) ?? []
        avoidedExercises = try values.decodeIfPresent([String].self, forKey: .avoidedExercises) ?? []
        movementLimitations = try values.decodeIfPresent([String].self, forKey: .movementLimitations)
    }

    /// Writes explicit nulls: leaving a field out would not clear it.
    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(goals, forKey: .goals)
        try values.encode(primaryGoal, forKey: .primaryGoal)
        try values.encode(experienceLevel, forKey: .experienceLevel)
        try values.encode(sessionMinutes, forKey: .sessionMinutes)
        try values.encode(location, forKey: .location)
        try values.encode(equipment, forKey: .equipment)
        try values.encode(avoidedExercises, forKey: .avoidedExercises)
        try values.encode(movementLimitations, forKey: .movementLimitations)
    }
}

struct FeatureAccess: Decodable, Equatable, Sendable {
    let key: String
    enum CodingKeys: String, CodingKey { case key = "feature_key" }
    static let chat = "ai_chatbot"
}

struct BillingStatus: Decodable, Equatable, Sendable {
    struct Subscription: Decodable, Equatable, Sendable {
        let status: String
        let cancellationScheduled: Bool
        var accessEndsAt: Date?
        var trialEnd: Date?

        enum CodingKeys: String, CodingKey {
            case status
            case cancellationScheduled = "cancellation_scheduled"
            case accessEndsAt = "access_ends_at"
            case trialEnd = "trial_end"
        }
    }

    struct TrialUsage: Decodable, Equatable, Sendable {
        let limit: Int
        let used: Int
    }

    let hasAccess: Bool
    var subscription: Subscription?
    var trialUsage: TrialUsage?

    enum CodingKeys: String, CodingKey {
        case hasAccess = "has_access"
        case subscription
        case trialUsage = "trial_usage"
    }
}

extension JSONDecoder {
    static let api: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            guard let date = parseTimestamp(text) ?? parseDay(text) else {
                throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Unreadable date"))
            }
            return date
        }
        return decoder
    }()
}
