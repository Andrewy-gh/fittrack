import Foundation
import Observation

/// One value from the server, kept on screen while a newer copy loads.
@MainActor @Observable
final class Resource<Value: Sendable> {
    private(set) var value: Value?
    private(set) var error: String?
    @ObservationIgnored private var loadedAt: Date?
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private let failure: String
    @ObservationIgnored private let fetch: @Sendable () async throws -> Value

    init(or failure: String, fetch: @escaping @Sendable () async throws -> Value) {
        self.failure = failure
        self.fetch = fetch
    }

    /// Loads unless a recent copy is already here. Callers share one request.
    func load(force: Bool = false) async {
        if let loading, !force { return await loading.value }
        if !force, let loadedAt, loadedAt.timeIntervalSinceNow > -30 { return }
        loading?.cancel()
        let task = Task {
            do {
                let next = try await fetch()
                guard !Task.isCancelled else { return }
                value = next
                error = nil
                loadedAt = .now
            } catch {
                guard !Task.isCancelled, !error.isCancellation else { return }
                self.error = error.message(or: failure)
            }
        }
        loading = task
        await task.value
        if loading == task { loading = nil }
    }

    func expire() {
        loadedAt = nil
        loading?.cancel()
        loading = nil
    }

    func set(_ value: Value) {
        expire()
        self.value = value
        error = nil
        loadedAt = .now
    }
}

/// The lifter's training data, shared by every screen that shows it.
@MainActor @Observable
final class TrainingStore {
    let backend: any TrainingBackend
    let isGuest: Bool
    let workouts: Resource<[WorkoutSummary]>
    let exercises: Resource<[ExerciseSummary]>
    let contributions: Resource<[ContributionData.Day]>
    let targets: Resource<[ExerciseTarget]>
    let latestNote: Resource<NewWorkoutContext.Note?>
    /// Changes whenever saved training does. Screens reload when they see it move.
    private(set) var revision = 0

    // A reset can outlive its card when the user navigates away.
    enum MuscleWrite { case saving, failed, reset }
    var muscleWrites: [Int: MuscleWrite] = [:]
    var classificationFeedback = ClassificationFeedback()

    @ObservationIgnored private var workoutDetails: [Int: Resource<WorkoutDetail>] = [:]
    @ObservationIgnored private var exerciseDetails: [Int: Resource<ExerciseDetail>] = [:]
    @ObservationIgnored private var metrics: [Int: Resource<[MetricsHistory.Point]>] = [:]
    @ObservationIgnored private var recent: [Int: Resource<[LoggedSet]>] = [:]

    init(backend: any TrainingBackend, isGuest: Bool) {
        self.backend = backend
        self.isGuest = isGuest
        workouts = Resource(or: "Couldn’t load your workouts.") { try await backend.workouts() }
        exercises = Resource(or: "Couldn’t load your exercises.") { try await backend.exercises() }
        contributions = Resource(or: "Couldn’t load your activity.") { try await backend.contributions() }
        targets = Resource(or: "Couldn’t load your goals.") { try await backend.targets() }
        latestNote = Resource(or: "Couldn’t load your last note.") { try await backend.latestNote() }
    }

    func workout(_ id: Int) -> Resource<WorkoutDetail> {
        keep(&workoutDetails, id) { [backend] in
            Resource(or: "Couldn’t load this workout.") { try await backend.workout(id) }
        }
    }

    func exercise(_ id: Int) -> Resource<ExerciseDetail> {
        keep(&exerciseDetails, id) { [backend] in
            Resource(or: "Couldn’t load this exercise.") { try await backend.exercise(id) }
        }
    }

    func metrics(_ id: Int) -> Resource<[MetricsHistory.Point]> {
        keep(&metrics, id) { [backend] in
            Resource(or: "Couldn’t load your progress.") { try await backend.metrics(id) }
        }
    }

    func recentSets(_ id: Int) -> Resource<[LoggedSet]> {
        keep(&recent, id) { [backend] in
            Resource(or: "Couldn’t load recent sets.") { try await backend.recentSets(id) }
        }
    }

    private func keep<T>(_ cache: inout [Int: T], _ id: Int, make: () -> T) -> T {
        if let known = cache[id] { return known }
        let made = make()
        cache[id] = made
        return made
    }

    func exerciseID(named name: String) -> Int? { exercises.value?.first { $0.name == name }?.id }
    func target(for id: Int?) -> ExerciseTarget? { targets.value?.first { $0.exerciseId == id } }

    var focuses: [String] { Set((workouts.value ?? []).compactMap { $0.focus?.nonEmpty }).sorted() }

    /// Runs a write, then marks everything it may have touched as out of date.
    func change<T: Sendable>(_ write: (any TrainingBackend) async throws -> T) async throws -> T {
        do {
            let result = try await write(backend)
            changed()
            return result
        } catch {
            // A lost connection can hide a write that worked.
            changed()
            throw error
        }
    }

    func changed() {
        workouts.expire()
        exercises.expire()
        contributions.expire()
        targets.expire()
        latestNote.expire()
        workoutDetails.values.forEach { $0.expire() }
        exerciseDetails.values.forEach { $0.expire() }
        metrics.values.forEach { $0.expire() }
        recent.values.forEach { $0.expire() }
        revision += 1
    }
}
