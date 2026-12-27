import SwiftUI

struct WorkoutDetailPage: View {
    let id: Int
    @Environment(TrainingStore.self) private var store
    @Environment(AppRouter.self) private var router
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var editing: Editing?
    @State private var isDeleting = false
    @State private var isWorking = false
    @State private var pending: WorkoutDraft?

    private struct Editing: Identifiable {
        let id: Int
        let detail: WorkoutDetail
    }

    var body: some View {
        let resource = store.workout(id)
        Page(refresh: { await resource.load(force: true) }) {
            ResourceView(resource: resource) { detail in content(detail) }
        }
        .task(id: store.revision) { await resource.load() }
        .fullScreenCover(item: $editing) { EditWorkoutPage(id: $0.id, detail: $0.detail) }
        .replacesWorkout($pending)
        .confirmationDialog("Are you absolutely sure?", isPresented: $isDeleting, titleVisibility: .visible) {
            Button("Delete Workout", role: .destructive) { Task { await delete() } }
        } message: {
            Text("""
                This action cannot be undone. This will permanently delete this workout \
                and all associated sets from your training history.
                """)
        }
    }

    @ViewBuilder private func content(_ detail: WorkoutDetail) -> some View {
        let date = detail.summary.flatMap { parseTimestamp($0.date) } ?? detail.sets.first?.workoutDate ?? .now
        let intent = detail.dateIntent ?? detail.sets.first?.dateIntent
        VStack(alignment: .leading, spacing: 12) {
            PageTitle(workoutDayText(date, intent))
            AdaptiveRow {
                if let focus = (detail.summary?.focus ?? detail.sets.first?.focus)?.nonEmpty { Text(focus).font(.subheadline.weight(.semibold)) }
                if let time = workoutTimeText(date, intent) { Text(time).font(.footnote).foregroundStyle(.faint) }
            }
            FlowLayout {
                Button("Repeat") {
                    let next = detail.repeated(on: .now)
                    if !beginWorkout(next) { pending = next }
                }
                .buttonStyle(.fit(.outline))
                Button("Edit") { editing = Editing(id: id, detail: detail) }.buttonStyle(.fit(.outline))
                Button("Delete") { isDeleting = true }.buttonStyle(.fit(.destructiveOutline))
            }
            .disabled(isWorking)
            if let duration = detail.durationSeconds {
                Text("Workout time · \(clockText(Double(duration)))").caption().monospacedDigit()
            }
        }
        if let notes = (detail.summary?.notes ?? detail.sets.first?.notes)?.nonEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Workout Notes").font(.headline)
                Text(notes).caption()
            }
            .foregroundStyle(.ink)
            .card()
        }
        totals(detail)
        VStack(alignment: .leading, spacing: 20) {
            SectionTitle("Exercises")
            ForEach(detail.exercises) { group in exercise(group) }
        }
    }

    @ViewBuilder private func totals(_ detail: WorkoutDetail) -> some View {
        let working = detail.sets.filter { $0.timing != nil }
        let work = working.reduce(0) { $0 + ($1.timing?.seconds ?? 0) }
        let rest = working.reduce(0) { $0 + ($1.timing?.restSeconds ?? 0) }
        let isTimedOnly = !detail.sets.isEmpty && detail.sets.allSatisfy { $0.setType == .timed }
        let common = [
            Stat(label: "Exercises", icon: "dumbbell", value: "\(detail.exercises.count)"),
            Stat(label: "Total Sets", icon: "number", value: "\(detail.sets.count)")
        ]
        VStack(alignment: .leading, spacing: 12) {
            if isTimedOnly {
                StatGrid(stats: common + [
                    Stat(label: "Work time", icon: "timer", value: clockText(Double(work))),
                    Stat(label: "Logged rest", icon: "clock", value: clockText(Double(rest)))
                ])
            } else {
                StatGrid(stats: common + [
                    Stat(
                        label: "Total Reps", icon: "arrow.counterclockwise",
                        value: weightText(Double(detail.sets.reduce(0) { $0 + $1.reps }))
                    ),
                    Stat(label: "Volume", icon: "scalemass", value: weightText(detail.sets.reduce(0) { $0 + $1.volume }))
                ])
                if !working.isEmpty {
                    Text("\(clockText(Double(work))) work · \(clockText(Double(rest))) logged rest").caption().monospacedDigit()
                }
            }
        }
    }

    private func exercise(_ group: WorkoutDetail.Group) -> some View {
        let reps = group.sets.reduce(0) { $0 + $1.reps }
        let volume = group.sets.reduce(0) { $0 + $1.volume }
        return VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(.line)
            Button { if group.id > 0 { router.push(.exercise(group.id)) } } label: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(group.name).font(.headline).foregroundStyle(.ink)
                    if reps > 0 { Text("\(weightText(Double(reps))) reps · \(weightText(volume)) vol").caption() }
                }
                .multilineTextAlignment(.leading)
            }
            .buttonStyle(.row)
            .accessibilityHint("Opens this exercise")
            SetTable(sets: group.sets)
        }
    }

    private func delete() async {
        isWorking = true
        defer { isWorking = false }
        do {
            try await store.change { try await $0.deleteWorkout(id) }
            toaster.show("Workout deleted")
            dismiss()
        } catch {
            toaster.show(error.message(or: "Couldn’t delete this workout. Try again."), isError: true)
        }
    }
}
