import SwiftUI

/// Offers the weights last logged for the same lifts when a chat draft leaves
/// them blank. Nothing changes until the lifter accepts.
struct LoggedWeightsSection: View {
    let draft: WorkoutDraft
    let api: APIClient
    @State private var history: [LoggedWeight] = []
    @State private var chosen: Set<String> = []
    @State private var isReviewing = false
    @State private var undo: Undo?

    private struct Undo {
        let previous: [WorkoutExercise]
        let applied: [WorkoutExercise]
    }

    var body: some View {
        let offers = LoggedWeight.offers(for: draft, from: history)
        VStack(alignment: .leading, spacing: 12) {
            if !offers.isEmpty || undo?.applied == draft.exercises {
                Text("Last logged weights").font(.subheadline.weight(.semibold))
            }
            if offers.count > 6 {
                Button("Review \(offers.count) matches") {
                    chosen = Set(offers.map(\.id))
                    isReviewing = true
                }
                .buttonStyle(.fit(.secondary))
            } else if !offers.isEmpty {
                ForEach(offers) { details($0) }
                Button("Use these logged weights") { apply(offers) }.buttonStyle(.fit(.secondary))
            }
            if let undo, undo.applied == draft.exercises {
                HStack {
                    Text("Weights applied").caption()
                    Button("Undo") {
                        WorkoutSession.shared.edit { $0.exercises = undo.previous }
                        self.undo = nil
                    }
                    .buttonStyle(.fit(.outline))
                }
            }
        }
        .foregroundStyle(.ink)
        .task(id: draft.id) { await load() }
        .sheet(isPresented: $isReviewing) {
            FitSheet(title: "Last logged weights", detail: "Select the logged weights to copy to the workout.") {
                ForEach(offers) { offer in
                    Toggle(isOn: Binding { chosen.contains(offer.id) } set: { isOn in
                        if isOn { chosen.insert(offer.id) } else { chosen.remove(offer.id) }
                    }) { details(offer) }
                        .toggleStyle(.checkbox)
                }
                let selected = offers.filter { chosen.contains($0.id) }
                Button(selected.isEmpty ? "Apply selected" : "Apply \(selected.count) selected") {
                    apply(selected)
                    isReviewing = false
                }
                .buttonStyle(.fit(.primary, fullWidth: true)).disabled(selected.isEmpty)
            }
        }
    }

    private func details(_ offer: LoggedWeight.Offer) -> some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(offer.match.name).font(.subheadline)
                Text("""
                    Set \(offer.set + 1) · \(count(offer.match.reps, "rep")) · \
                    \(offer.match.setType == .warmup ? "warm-up" : "working")
                    """)
                    .font(.caption).foregroundStyle(.faint)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text("\(weightText(offer.match.weight)) lb").font(.subheadline.weight(.semibold))
                Text(offer.match.dayText).font(.caption).foregroundStyle(.faint)
            }
            .monospacedDigit()
        }
    }

    private func load() async {
        struct Body: Encodable { let date: String; let exerciseNames: [String]; let timezone: String }
        let names = draft.exercises.filter { $0.sets.contains { $0.weight == nil } }.map(\.name)
        guard !names.isEmpty, names.count <= 100 else { return }
        // An optional convenience: when it fails, the workout is still complete.
        history = (try? await api.send(
            .post, "ai/workout-draft/logged-weights",
            body: Body(date: apiTimestamp(draft.date), exerciseNames: names, timezone: TimeZone.current.identifier)
        )) ?? []
    }

    private func apply(_ offers: [LoggedWeight.Offer]) {
        let previous = draft.exercises
        WorkoutSession.shared.edit { draft in
            for offer in offers { draft.exercises[offer.exercise].sets[offer.set].weight = offer.match.weight }
        }
        undo = Undo(previous: previous, applied: WorkoutSession.shared.draft?.exercises ?? [])
    }
}

struct LoggedWeight: Decodable, Equatable {
    var catalogId: String?
    let name: String
    let reps: Int
    let setType: SetType
    let weight: Double
    let workoutDate: String

    var dayText: String {
        parseDay(workoutDate)?.formatted(.dateTime.month(.abbreviated).day().year()) ?? workoutDate
    }

    struct Offer: Identifiable {
        let exercise: Int
        let set: Int
        let match: LoggedWeight
        var id: String { "\(exercise):\(set)" }
    }

    /// Only exact matches: the same lift, reps and kind of set, still blank.
    static func offers(for draft: WorkoutDraft, from history: [LoggedWeight]) -> [Offer] {
        let names = Dictionary(grouping: draft.exercises, by: \.name)
        var offers: [Offer] = []
        for (position, exercise) in draft.exercises.enumerated() where names[exercise.name]?.count == 1 {
            for (index, set) in exercise.sets.enumerated() where set.weight == nil && set.timing == nil {
                let match = history.first {
                    $0.name == exercise.name && $0.reps == set.reps && $0.setType == set.setType && $0.weight > 0
                        && (exercise.catalogID == nil || exercise.catalogID == $0.catalogId)
                }
                if let match { offers.append(Offer(exercise: position, set: index, match: match)) }
            }
        }
        return offers
    }
}
