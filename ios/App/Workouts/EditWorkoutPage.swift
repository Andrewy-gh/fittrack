import SwiftUI

/// Corrects a saved workout. Changes stay here until they are saved.
struct EditWorkoutPage: View {
    let id: Int
    private let version: Int?
    private let original: WorkoutDraft
    private let header: WorkoutDetail.Header?
    private let intent: DateIntent?
    @Environment(TrainingStore.self) private var store
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var draft: WorkoutDraft
    @State private var path: [Step] = []
    @State private var isDiscarding = false
    @State private var conflict = false
    @State private var isReloading = false
    @State private var isSaving = false
    @State private var error: String?

    private enum Step: Hashable { case choose, exercise(UUID) }

    init(id: Int, detail: WorkoutDetail) {
        self.id = id
        version = detail.version
        header = detail.summary
        intent = detail.dateIntent
        let date = detail.summary.flatMap { parseTimestamp($0.date) } ?? detail.sets.first?.workoutDate ?? .now
        var draft = WorkoutDraft(date: date)
        draft.dateIntent = detail.dateIntent
        draft.notes = detail.summary?.notes ?? ""
        draft.focus = detail.summary?.focus ?? ""
        draft.exercises = detail.exercises.map { group in
            WorkoutExercise(name: group.name, sets: group.sets.map {
                WorkoutSet(reps: $0.reps, setType: $0.setType, weight: $0.weight, timing: $0.timing)
            })
        }
        original = draft
        _draft = State(initialValue: draft)
    }

    var body: some View {
        NavigationStack(path: $path) {
            Page(spacing: 20) {
                PageTitle("Edit Training")
                WorkoutForm(
                    draft: draft, edit: { $0(&draft) },
                    openExercise: { path.append(.exercise($0)) }, addExercise: { path.append(.choose) }
                )
                let problem = workoutError(exercises: draft.exercises, notes: draft.notes, focus: draft.focus)
                if let message = error ?? problem { ErrorText(message) }
                if conflict {
                    Button("Load latest workout") { isReloading = true }
                        .buttonStyle(.fit(.outline))
                }
                Button(isSaving ? "Saving…" : "Save") { Task { await save() } }
                    .buttonStyle(.fit(.primary, large: true, fullWidth: true))
                    .disabled(isSaving || problem != nil || draft == original)
            }
            .disabled(isSaving)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { draft == original ? dismiss() : (isDiscarding = true) }.disabled(isSaving)
                }
            }
            .navigationDestination(for: Step.self) { step in
                switch step {
                case .choose:
                    ChooseExercisePage { choice in
                        draft.add(choice)
                        if let added = draft.exercises.first(where: { $0.name == choice.name }) {
                            path = [.exercise(added.id)]
                        }
                    }
                case .exercise(let exercise):
                    EditExercisePage(draft: $draft, id: exercise)
                }
            }
        }
        .confirmationDialog("Discard your edits and load the latest workout?", isPresented: $isReloading, titleVisibility: .visible) {
            Button("Discard edits and reload", role: .destructive) { Task { await reload() } }
            Button("Keep editing", role: .cancel) {}
        }
        .confirmationDialog("Discard workout edits?", isPresented: $isDiscarding, titleVisibility: .visible) {
            Button("Discard edits", role: .destructive) { dismiss() }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("Your changes to this workout haven’t been saved.")
        }
    }

    private func reload() async {
        isSaving = true
        defer { isSaving = false }
        do {
            let latest = try await store.backend.workout(id)
            store.workout(id).set(latest)
            dismiss()
        } catch {
            self.error = "Couldn’t load the latest workout. Your edits are still here."
        }
    }

    private func save() async {
        isSaving = true
        error = nil
        defer { isSaving = false }
        var request = draft.request(at: .now, expectedVersion: version)
        // An untouched date goes back exactly as it came, whatever its precision.
        if draft.date == original.date, draft.dateIntent == original.dateIntent, let header {
            request.date = header.date
            request.dateIntent = intent
        }
        do {
            try await store.change { try await $0.update(id, request) }
            toaster.show("Workout updated")
            dismiss()
        } catch let failure as APIError where failure.status == 409 {
            // The server also uses 409 for historical 1RM conflicts. Keep its explanation.
            // No machine-readable conflict type is available on this endpoint.
            conflict = failure.message.hasPrefix("This workout was changed somewhere else.")
            error = failure.message
        } catch {
            self.error = error.message(or: "Couldn’t confirm the changes. Check the workout before saving again.")
        }
    }
}

private struct EditExercisePage: View {
    @Binding var draft: WorkoutDraft
    let id: UUID
    @Environment(TrainingStore.self) private var store
    @State private var editor: Editor?

    private struct Editor: Identifiable {
        let id = UUID()
        /// Nil adds a set.
        var index: Int?
        let effort: Effort
        var seconds: Int?
        let title: String
    }

    var body: some View {
        Page {
            if let exercise = draft.exercise(id) {
                PageTitle(exercise.name)
                VStack(alignment: .leading, spacing: 12) {
                    Text("Sets").font(.headline)
                    ForEach(Array(exercise.sets.enumerated()), id: \.offset) { index, set in row(index, set) }
                    if exercise.sets.isEmpty { Placeholder(text: "No sets yet.") }
                    buttons(exercise)
                }
                .foregroundStyle(.ink)
                if let known = store.exerciseID(named: exercise.name) { RecentSetsReadOnly(id: known) }
            }
        }
        .sheet(item: $editor) { editor in
            EffortEditor(
                title: editor.title,
                detail: editor.seconds == nil
                    ? "Enter the weight and reps for this set."
                    : "Enter the work time and measurements for this effort.",
                effort: editor.effort, seconds: editor.seconds,
                action: editor.index == nil ? (editor.effort.kind == .cardio ? "Save Interval" : "Save Set") : "Update set",
                locksKind: editor.seconds == nil,
                onRemove: editor.index.map { index in { draft.removeSet(index, from: id) } }
            ) { effort, seconds in save(editor, effort, seconds) }
        }
    }

    private func row(_ index: Int, _ set: WorkoutSet) -> some View {
        Button {
            editor = Editor(
                index: index, effort: Effort(set), seconds: set.timing?.seconds,
                title: set.timing == nil ? "Edit Set" : "Edit timed set"
            )
        } label: {
            AdaptiveRow(spacing: 12) {
                Text("#\(index + 1)").foregroundStyle(.faint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(Effort(set).summary).fontWeight(.semibold)
                    if let timing = set.timing {
                        Text(timing.workLabel).font(.caption).foregroundStyle(.faint)
                    } else {
                        Text("\(weightText(set.volume)) vol").font(.caption).foregroundStyle(.faint)
                    }
                }
                Spacer(minLength: 0)
                Badge(text: set.setType.rawValue)
            }
            .monospacedDigit()
            .card(12)
        }
        .buttonStyle(.row)
        .accessibilityHint("Edits this set")
    }

    private func buttons(_ exercise: WorkoutExercise) -> some View {
        let next = Effort(following: exercise.sets.last, named: exercise.name)
        return FlowLayout {
            Button("Add Set") {
                editor = Editor(effort: Effort(weight: next.weight, reps: next.reps), title: "Add Set")
            }
            .buttonStyle(.fit(.outline))
            Button(next.kind == .cardio ? "Add Interval" : "Add Timed Set") {
                editor = Editor(
                    effort: next, seconds: exercise.sets.last?.timing?.seconds ?? 30,
                    title: next.kind == .cardio ? "Add Interval" : "Add Timed Set"
                )
            }
            .buttonStyle(.fit(.outline))
            if let last = exercise.sets.last {
                Button {
                    // A copy hasn't been rested after yet.
                    var copy = last
                    copy.timing?.restSeconds = nil
                    change { $0.append(copy) }
                } label: { Label("Repeat \(Effort(last).summary)", systemImage: "plus") }
                    .buttonStyle(.fit(.outline))
            }
        }
    }

    private func save(_ editor: Editor, _ effort: Effort, _ seconds: Int?) {
        change { sets in
            if let index = editor.index, sets.indices.contains(index) {
                sets[index] = sets[index].replacing(effort, seconds: seconds)
            } else if let seconds {
                sets.append(effort.measured(seconds: seconds, restTarget: AlertCenter.shared.settings.defaultRest))
            } else {
                sets.append(effort.untimedSet)
            }
        }
    }

    private func change(_ body: (inout [WorkoutSet]) -> Void) {
        guard let position = draft.exercises.firstIndex(where: { $0.id == id }) else { return }
        body(&draft.exercises[position].sets)
    }
}

/// Recent sets without links, since an edit has its own navigation.
private struct RecentSetsReadOnly: View {
    let id: Int
    @Environment(TrainingStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let sets = store.recentSets(id).value, !sets.isEmpty {
                Text("Recent Sets").font(.headline)
                SetTable(sets: sets.reversed())
            }
        }
        .foregroundStyle(.ink)
        .task { await store.recentSets(id).load() }
    }
}
