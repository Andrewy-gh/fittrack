import SwiftUI

/// Suggestions sent by assistants connected to the account.
struct AssistantDraftsSection: View {
    let drafts: Resource<[AssistantDraft]>
    let logged: [WorkoutSummary]
    @State private var isShowingAll = false

    private var waiting: [AssistantDraft] {
        let used = Set(logged.compactMap(\.assistantDraftId))
        return (drafts.value ?? []).filter { !used.contains($0.id) }
    }

    var body: some View {
        if let first = waiting.first {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Label("Assistant drafts", systemImage: "sparkles").font(.headline).foregroundStyle(.ink)
                    Spacer()
                    if waiting.count > 1 {
                        Button("View all (\(waiting.count))") { isShowingAll = true }
                            .font(.subheadline).foregroundStyle(.faint)
                    }
                }
                AssistantDraftCard(draft: first, drafts: drafts)
            }
            .sheet(isPresented: $isShowingAll) {
                FitSheet(
                    title: "Assistant drafts",
                    detail: "\(waiting.count) available · \(drafts.value?.count ?? 0) of 10 slots used"
                ) {
                    ForEach(waiting) { draft in
                        AssistantDraftCard(draft: draft, drafts: drafts) { isShowingAll = false }
                    }
                }
            }
        } else if drafts.value == nil, let error = drafts.error {
            Placeholder(text: error, action: "Try again") { Task { await drafts.load(force: true) } }
        }
    }
}

private struct AssistantDraftCard: View {
    let draft: AssistantDraft
    let drafts: Resource<[AssistantDraft]>
    var onStart: () -> Void = {}
    @Environment(AppModel.self) private var app
    @Environment(Toaster.self) private var toaster
    @State private var isExpanded = false
    @State private var isRemoving = false
    @State private var pending: WorkoutDraft?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(draft.proposal.focus).font(.headline)
                    Text("""
                        \(draft.client) · \(draft.createdAt.formatted(date: .abbreviated, time: .omitted)) · \
                        \(count(draft.proposal.exercises.count, "exercise"))
                        """)
                        .font(.caption).foregroundStyle(.faint)
                }
                Spacer()
                Menu {
                    Button("Remove suggestion", systemImage: "trash", role: .destructive) { isRemoving = true }
                } label: {
                    Image(systemName: "ellipsis").foregroundStyle(.faint).frame(width: 44, height: 32).contentShape(.rect)
                }
                .accessibilityLabel("Options for \(draft.proposal.focus)")
            }
            Text(draft.proposal.exercises.map(\.name).joined(separator: " · ")).caption()
            DisclosureGroup("Review sets and notes", isExpanded: $isExpanded) {
                VStack(alignment: .leading, spacing: 10) {
                    if let notes = draft.proposal.notes?.nonEmpty { Text(notes).caption() }
                    ForEach(Array(draft.proposal.exercises.enumerated()), id: \.offset) { _, exercise in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(exercise.name).font(.subheadline.weight(.medium))
                            ForEach(Array(exercise.sets.enumerated()), id: \.offset) { index, set in
                                Text(line(index, set)).font(.caption).foregroundStyle(.faint).monospacedDigit()
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 8)
            }
            .font(.subheadline)
            Button("Start workout") {
                let next = draft.workout(on: .now)
                if !beginWorkout(next) { pending = next } else { onStart() }
            }
            .buttonStyle(.fit(.primary, fullWidth: true))
        }
        .foregroundStyle(.ink)
        .card()
        .replacesWorkout($pending) { onStart() }
        .confirmationDialog("Remove suggestion?", isPresented: $isRemoving, titleVisibility: .visible) {
            Button("Remove suggestion", role: .destructive) { Task { await remove() } }
        } message: {
            Text("""
                Remove “\(draft.proposal.focus)” from your account? \
                Your logged workouts and local edits stay unchanged.
                """)
        }
    }

    private func line(_ index: Int, _ set: AssistantDraft.Proposal.Exercise.Set) -> String {
        let weight = set.weightLb.map { "\(weightText($0)) lb × " } ?? ""
        return "\(index + 1). \(weight)\(count(set.reps, "rep"))\(set.setType == .warmup ? " · Warmup" : "")"
    }

    private func remove() async {
        do {
            try await app.account?.api.perform(.delete, "assistant-drafts/\(draft.id)")
            drafts.set((drafts.value ?? []).filter { $0.id != draft.id })
        } catch {
            toaster.show("Couldn’t confirm the removal. Check your drafts and try again.", isError: true)
            await drafts.load(force: true)
        }
    }
}

// MARK: Starting over an existing workout

/// Opens a workout. Returns false when another one is already in progress.
@MainActor
func beginWorkout(_ next: WorkoutDraft) -> Bool {
    let session = WorkoutSession.shared
    if let current = session.draft, current.hasContent {
        // Opening the same suggestion again continues it.
        guard current.source == next.source, next.isGenerated else { return false }
    } else {
        session.begin(next)
    }
    AppRouter.shared.show(.newWorkout)
    return true
}

private struct ReplacesWorkout: ViewModifier {
    @Binding var pending: WorkoutDraft?
    let onStart: () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Replace your workout in progress?",
            isPresented: Binding { pending != nil } set: { if !$0 { pending = nil } },
            titleVisibility: .visible, presenting: pending
        ) { next in
            Button("Replace workout", role: .destructive) {
                WorkoutSession.shared.begin(next)
                AppRouter.shared.show(.newWorkout)
                onStart()
            }
            Button("Keep current workout", role: .cancel) {}
        } message: { _ in
            Text("“\(WorkoutSession.shared.draft?.title ?? "Workout")” hasn’t been saved. Its sets will be discarded.")
        }
    }
}

extension View {
    /// Asks before starting `pending` over an unsaved workout.
    func replacesWorkout(_ pending: Binding<WorkoutDraft?>, onStart: @escaping () -> Void = {}) -> some View {
        modifier(ReplacesWorkout(pending: pending, onStart: onStart))
    }
}
