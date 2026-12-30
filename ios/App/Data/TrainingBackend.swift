import Foundation

/// Where training data lives: the signed-in account, or this device for guests.
protocol TrainingBackend: Sendable {
    func workouts() async throws -> [WorkoutSummary]
    func workout(_ id: Int) async throws -> WorkoutDetail
    func create(_ workout: WorkoutRequest, saveKey: UUID?) async throws
    func update(_ id: Int, _ workout: WorkoutRequest) async throws
    func deleteWorkout(_ id: Int) async throws
    func latestNote() async throws -> NewWorkoutContext.Note?
    func renameFocus(_ source: String, to destination: String, expecting count: Int) async throws
    func contributions() async throws -> [ContributionData.Day]

    func exercises() async throws -> [ExerciseSummary]
    func exercise(_ id: Int) async throws -> ExerciseDetail
    func createExercise(_ addition: ExerciseAddition) async throws -> ExerciseSummary
    func renameExercise(_ id: Int, to name: String) async throws
    func deleteExercise(_ id: Int) async throws
    func recentSets(_ id: Int) async throws -> [LoggedSet]
    func metrics(_ id: Int) async throws -> [MetricsHistory.Point]
    /// Nil clears a manual value.
    func setHistorical1RM(_ value: Double?, for id: Int) async throws
    func recomputeHistorical1RM(_ id: Int) async throws
    func targets() async throws -> [ExerciseTarget]
    func saveTarget(_ target: ExerciseTarget, for id: Int) async throws
}

struct RemoteBackend: TrainingBackend {
    let api: APIClient
    private var zone: [String: String] { ["timezone": TimeZone.current.identifier] }

    func workouts() async throws -> [WorkoutSummary] { try await api.get("workouts") }
    func workout(_ id: Int) async throws -> WorkoutDetail { try await api.get("workouts/\(id)") }
    func create(_ workout: WorkoutRequest, saveKey: UUID?) async throws {
        try await api.perform(.post, "workouts", body: workout, idempotencyKey: saveKey)
    }
    func update(_ id: Int, _ workout: WorkoutRequest) async throws {
        guard workout.expectedVersion != nil else {
            throw APIError(status: 0, message: "Reload this workout before editing it. Its version is missing.")
        }
        try await api.perform(.put, "workouts/\(id)", body: workout)
    }
    func deleteWorkout(_ id: Int) async throws { try await api.perform(.delete, "workouts/\(id)") }

    func latestNote() async throws -> NewWorkoutContext.Note? {
        let context: NewWorkoutContext = try await api.get("workouts/new-workout-context")
        return context.latestWorkoutNote
    }

    func renameFocus(_ source: String, to destination: String, expecting count: Int) async throws {
        struct Body: Encodable { let source, destination: String; let expectedCount: Int }
        try await api.perform(
            .post, "workouts/focus-values/rename",
            body: Body(source: source, destination: destination, expectedCount: count)
        )
    }

    func contributions() async throws -> [ContributionData.Day] {
        let data: ContributionData = try await api.get("workouts/contribution-data", query: zone)
        return data.days ?? []
    }

    func exercises() async throws -> [ExerciseSummary] { try await api.get("exercises") }
    func exercise(_ id: Int) async throws -> ExerciseDetail { try await api.get("exercises/\(id)") }
    func createExercise(_ addition: ExerciseAddition) async throws -> ExerciseSummary {
        // POST gets or creates by name. Catalog links are a separate write.
        try await api.send(.post, "exercises", body: ["name": addition.name])
    }
    func renameExercise(_ id: Int, to name: String) async throws {
        try await api.perform(.patch, "exercises/\(id)", body: ["name": name])
    }
    func deleteExercise(_ id: Int) async throws { try await api.perform(.delete, "exercises/\(id)") }
    func recentSets(_ id: Int) async throws -> [LoggedSet] { try await api.get("exercises/\(id)/recent-sets") }

    func metrics(_ id: Int) async throws -> [MetricsHistory.Point] {
        let history: MetricsHistory = try await api.get("exercises/\(id)/metrics-history", query: zone)
        return history.points ?? []
    }

    private struct Historical: Encodable { let mode: String; var historical_1rm: Double? }
    func setHistorical1RM(_ value: Double?, for id: Int) async throws {
        try await api.perform(
            .patch, "exercises/\(id)/historical-1rm", body: Historical(mode: "manual", historical_1rm: value)
        )
    }
    func recomputeHistorical1RM(_ id: Int) async throws {
        try await api.perform(.patch, "exercises/\(id)/historical-1rm", body: Historical(mode: "recompute"))
    }

    func targets() async throws -> [ExerciseTarget] { try await api.get("exercise-targets") }
    func saveTarget(_ target: ExerciseTarget, for id: Int) async throws {
        try await api.perform(.put, "exercise-targets/\(id)", body: target)
    }
}

/// Sample training data kept on this device, so every screen works signed out.
actor GuestBackend: TrainingBackend {
    private var store: GuestStore
    private let file: URL?

    init() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-isolated-demo") {
            self.file = nil
            store = GuestStore.sample()
            return
        }
        #endif
        let file = URL.applicationSupportDirectory.appending(path: "guest.json")
        self.file = file
        store = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(GuestStore.self, from: $0) }
            ?? GuestStore.sample()
    }

    private func change<T>(_ body: (inout GuestStore) throws -> T) throws -> T {
        var next = store
        let result = try body(&next)
        if let file {
            try FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
            try JSONEncoder().encode(next).write(to: file, options: .atomic)
        }
        store = next
        return result
    }

    private func found<T>(_ value: T?) throws -> T {
        guard let value else { throw APIError(status: 404, message: "This is no longer available.") }
        return value
    }

    func workouts() -> [WorkoutSummary] { store.summaries }
    func workout(_ id: Int) throws -> WorkoutDetail { try found(store.detail(id)) }
    func create(_ workout: WorkoutRequest, saveKey: UUID?) throws { try change { $0.save(workout, id: nil) } }
    func update(_ id: Int, _ workout: WorkoutRequest) throws { try change { $0.save(workout, id: id) } }
    func deleteWorkout(_ id: Int) throws { try change { $0.deleteWorkout(id) } }
    func latestNote() -> NewWorkoutContext.Note? { store.latestNote }
    func renameFocus(_ source: String, to destination: String, expecting count: Int) throws {
        try change { $0.renameFocus(source, to: destination) }
    }
    func contributions() -> [ContributionData.Day] { store.contributions }
    func exercises() -> [ExerciseSummary] { store.exerciseList }
    func exercise(_ id: Int) throws -> ExerciseDetail { try found(store.exerciseDetail(id)) }
    func createExercise(_ addition: ExerciseAddition) throws -> ExerciseSummary {
        try change { $0.exercise(named: addition.name, catalogID: addition.catalog?.id).summary }
    }
    func renameExercise(_ id: Int, to name: String) throws {
        guard !store.exercises.contains(where: { $0.id != id && $0.name == name }) else {
            throw APIError(status: 409, message: "You already have an exercise with this name.")
        }
        try change { $0.updateExercise(id) { $0.name = name } }
    }
    func deleteExercise(_ id: Int) throws { try change { $0.deleteExercise(id) } }
    func recentSets(_ id: Int) -> [LoggedSet] { store.recentSets(id) }
    func metrics(_ id: Int) -> [MetricsHistory.Point] { store.metrics(id) }
    func setHistorical1RM(_ value: Double?, for id: Int) throws {
        try change { $0.updateExercise(id) { $0.setHistorical(value, workout: nil) } }
    }
    func recomputeHistorical1RM(_ id: Int) throws {
        let best = store.best(id)
        try change { $0.updateExercise(id) { $0.setHistorical(best?.value, workout: best?.workout) } }
    }
    func targets() -> [ExerciseTarget] { store.exercises.compactMap(\.target) }
    func saveTarget(_ target: ExerciseTarget, for id: Int) throws {
        var saved = target
        saved.exerciseId = id
        saved.version = (target.version ?? 0) + 1
        try change { $0.updateExercise(id) { $0.target = saved } }
    }
}
