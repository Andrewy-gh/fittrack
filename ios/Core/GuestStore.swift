import Foundation

/// The training log a guest keeps on this device. It answers the same questions
/// as the server so guests and accounts share every screen.
struct GuestStore: Codable, Equatable, Sendable {
    static let sampleCatalog = [
        CatalogEntry(id: "Barbell_Curl", name: "Barbell Curl", equipment: "barbell",
                     primaryMuscles: ["biceps"], secondaryMuscles: ["forearms"]),
        CatalogEntry(id: "Barbell_Bench_Press_-_Medium_Grip", name: "Barbell Bench Press - Medium Grip",
                     equipment: "barbell", primaryMuscles: ["chest"], secondaryMuscles: ["shoulders", "triceps"])
    ]

    struct Exercise: Codable, Equatable, Sendable {
        let id: Int
        var name: String
        var catalogID: String?
        var historical: Double?
        var historicalUpdatedAt: Date?
        var historicalWorkout: Int?
        var target: ExerciseTarget?

        var summary: ExerciseSummary { ExerciseSummary(id: id, name: name, catalogID: catalogID) }

        mutating func setHistorical(_ value: Double?, workout: Int?) {
            historical = value
            historicalUpdatedAt = value == nil ? nil : .now
            historicalWorkout = workout
        }
    }

    struct Entry: Codable, Equatable, Sendable {
        var exercise: Int
        var sets: [WorkoutSet]
    }

    struct Workout: Codable, Equatable, Sendable {
        let id: Int
        var date: String
        var intent: DateIntent?
        var notes: String?
        var focus: String?
        var duration: Int?
        var entries: [Entry]

        var instant: Date { parseTimestamp(date) ?? .distantPast }
    }

    var exercises: [Exercise] = []
    var workouts: [Workout] = []
    private var nextID = 1

    private mutating func newID() -> Int {
        defer { nextID += 1 }
        return nextID
    }

    // MARK: Writing

    mutating func exercise(named name: String, catalogID: String? = nil) -> Exercise {
        if let known = exercises.first(where: { $0.name == name }) { return known }
        let exercise = Exercise(id: newID(), name: name, catalogID: catalogID)
        exercises.append(exercise)
        return exercise
    }

    mutating func updateExercise(_ id: Int, _ change: (inout Exercise) -> Void) {
        guard let index = exercises.firstIndex(where: { $0.id == id }) else { return }
        change(&exercises[index])
    }

    mutating func deleteExercise(_ id: Int) {
        exercises.removeAll { $0.id == id }
        for index in workouts.indices { workouts[index].entries.removeAll { $0.exercise == id } }
    }

    mutating func save(_ request: WorkoutRequest, id: Int?) {
        let existing = workouts.firstIndex { $0.id == id }
        let workout = Workout(
            id: existing.map { workouts[$0].id } ?? newID(), date: request.date, intent: request.dateIntent,
            notes: request.notes, focus: request.workoutFocus,
            duration: request.durationSeconds ?? existing.flatMap { workouts[$0].duration },
            entries: request.exercises.map { Entry(exercise: exercise(named: $0.name).id, sets: $0.sets) }
        )
        if let existing { workouts[existing] = workout } else { workouts.append(workout) }
        forgetRecords(from: workout.id)
        for id in Set(workout.entries.map(\.exercise)) {
            guard let best = best(id), best.workout == workout.id else { continue }
            updateExercise(id) { if best.value > $0.historical ?? 0 { $0.setHistorical(best.value, workout: best.workout) } }
        }
    }

    mutating func deleteWorkout(_ id: Int) {
        workouts.removeAll { $0.id == id }
        forgetRecords(from: id)
    }

    /// A max taken from a workout falls back to the next best when it changes.
    private mutating func forgetRecords(from workout: Int) {
        for exercise in exercises where exercise.historicalWorkout == workout {
            let best = best(exercise.id)
            updateExercise(exercise.id) { $0.setHistorical(best?.value, workout: best?.workout) }
        }
    }

    mutating func renameFocus(_ source: String, to destination: String) {
        for index in workouts.indices where workouts[index].focus == source { workouts[index].focus = destination }
    }

    // MARK: Reading

    var exerciseList: [ExerciseSummary] { exercises.sorted { $0.name < $1.name }.map(\.summary) }

    private var newestFirst: [Workout] { workouts.sorted { ($0.instant, $0.id) > ($1.instant, $1.id) } }

    var summaries: [WorkoutSummary] {
        newestFirst.map {
            WorkoutSummary(
                id: $0.id, date: $0.instant, dateIntent: $0.intent, notes: $0.notes, focus: $0.focus,
                durationSeconds: $0.duration
            )
        }
    }

    var latestNote: NewWorkoutContext.Note? {
        newestFirst.lazy.compactMap { workout in
            workout.notes.map {
                NewWorkoutContext.Note(workoutId: workout.id, date: workout.instant, dateIntent: workout.intent, note: $0)
            }
        }.first
    }

    private func logged(_ workout: Workout, only id: Int? = nil) -> [LoggedSet] {
        var logged: [LoggedSet] = []
        for (order, entry) in workout.entries.enumerated() where id == nil || entry.exercise == id {
            let name = exercises.first { $0.id == entry.exercise }?.name
            for (index, set) in entry.sets.enumerated() {
                logged.append(LoggedSet(
                    id: workout.id * 10_000 + order * 100 + index, workoutID: workout.id, workoutDate: workout.instant,
                    dateIntent: workout.intent, focus: workout.focus, notes: workout.notes, exerciseID: entry.exercise,
                    exerciseName: name, exerciseOrder: order + 1, setOrder: index + 1,
                    reps: set.reps, setType: set.setType, weight: set.weight, timing: set.timing
                ))
            }
        }
        return logged
    }

    func detail(_ id: Int) -> WorkoutDetail? {
        workouts.first { $0.id == id }.map {
            WorkoutDetail(
                sets: logged($0), summary: .init(id: id, date: $0.date, notes: $0.notes, focus: $0.focus),
                dateIntent: $0.intent, durationSeconds: $0.duration
            )
        }
    }

    func exerciseDetail(_ id: Int) -> ExerciseDetail? {
        exercises.first { $0.id == id }.map {
            ExerciseDetail(
                exercise: .init(
                    id: id, name: $0.name, bestE1RM: best(id)?.value, historical1RM: $0.historical,
                    historicalUpdatedAt: $0.historicalUpdatedAt, historicalWorkoutID: $0.historicalWorkout,
                    catalog: $0.catalogID.flatMap { id in Self.sampleCatalog.first { $0.id == id } }
                ),
                sets: newestFirst.flatMap { logged($0, only: id) }
            )
        }
    }

    func recentSets(_ id: Int) -> [LoggedSet] {
        var recent: [LoggedSet] = []
        for workout in newestFirst where recent.count < 3 { recent += logged(workout, only: id).reversed() }
        return Array(recent.prefix(3))
    }

    func best(_ id: Int) -> (value: Double, workout: Int)? {
        var best: (value: Double, workout: Int)?
        for workout in workouts {
            for set in logged(workout, only: id) where set.setType == .working && set.estimatedMax > (best?.value ?? 0) {
                best = (set.estimatedMax, workout.id)
            }
        }
        return best
    }

    func metrics(_ id: Int) -> [MetricsHistory.Point] {
        let reference = exercises.first { $0.id == id }?.historical ?? best(id)?.value ?? 0
        var points: [MetricsHistory.Point] = []
        for workout in newestFirst.reversed() {
            let sets = logged(workout, only: id).filter { $0.setType == .working }
            if sets.isEmpty { continue }
            let estimates: [Double] = sets.map(\.estimatedMax)
            let intensities: [Double] = sets.map { reference > 0 ? ($0.weight ?? 0) / reference * 100 : 0 }
            points.append(MetricsHistory.Point(
                date: dayKey(workoutDay(workout.instant, workout.intent)), workoutID: workout.id,
                bestE1RM: estimates.max(), averageE1RM: estimates.reduce(0, +) / Double(sets.count),
                averageIntensity: intensities.reduce(0, +) / Double(sets.count), bestIntensity: intensities.max(),
                volume: sets.map(\.volume).reduce(0, +)
            ))
        }
        return points
    }

    var contributions: [ContributionData.Day] {
        let days = Dictionary(grouping: newestFirst) { dayKey(workoutDay($0.instant, $0.intent)) }
        return days.keys.sorted().map { day in
            var count = 0
            var summaries: [ContributionData.Workout] = []
            for workout in days[day] ?? [] {
                let working = logged(workout).filter { $0.setType != .warmup }
                count += working.count
                summaries.append(ContributionData.Workout(
                    id: workout.id, time: workout.date, focus: workout.focus,
                    volume: working.map(\.volume).reduce(0, +), dateIntent: workout.intent
                ))
            }
            let level = count == 0 ? 0 : min(4, (count - 1) / 5 + 1)
            return ContributionData.Day(date: day, count: count, level: level, workouts: summaries)
        }
    }

    // MARK: Sample

    /// The three sessions the web demo starts with.
    static func sample(on now: Date = .now) -> GuestStore {
        var store = GuestStore()
        func sets(_ warmups: Int, _ values: [(Double?, Int)]) -> [WorkoutSet] {
            values.enumerated().map {
                WorkoutSet(reps: $1.1, setType: $0 < warmups ? .warmup : .working, weight: $1.0)
            }
        }
        func add(_ daysAgo: Int, _ focus: String, _ notes: String, _ exercises: [(String, [WorkoutSet])]) {
            let day = trainingCalendar.date(byAdding: .day, value: -daysAgo, to: now)!
            store.save(WorkoutRequest(
                date: day, dateIntent: DateIntent(kind: .calendar, date: dayKey(day)), notes: notes, focus: focus,
                exercises: exercises.map { WorkoutExercise(name: $0.0, sets: $0.1) }
            ), id: nil)
        }
        for name in ["Barbell Squat", "Bench Press", "Deadlift", "Overhead Press", "Pull-ups"] {
            _ = store.exercise(named: name)
        }
        add(7, "Lower Body", "Felt strong today, good depth on squats", [
            ("Barbell Squat", sets(1, [(135, 8), (185, 5), (185, 5), (185, 5)])),
            ("Deadlift", sets(1, [(135, 5), (225, 5), (225, 5)]))
        ])
        add(5, "Upper Body Push", "Bench press PR! Hit 185lbs for 3 reps", [
            ("Bench Press", sets(2, [(95, 10), (135, 5), (185, 3), (165, 8), (165, 8)])),
            ("Overhead Press", sets(1, [(65, 8), (95, 5), (95, 5), (95, 4)]))
        ])
        add(2, "Lower Body", "Deadlifts moving well, grip was limiting factor", [
            ("Barbell Squat", sets(1, [(135, 8), (195, 5), (195, 5), (195, 4)])),
            ("Deadlift", sets(1, [(135, 5), (245, 5), (245, 5)])),
            ("Pull-ups", sets(0, [(nil, 8), (nil, 7), (nil, 6)]))
        ])
        return store
    }
}

extension LoggedSet {
    /// Epley's estimate of a one-rep max.
    var estimatedMax: Double { (weight ?? 0) * (1 + Double(reps) / 30) }
}
