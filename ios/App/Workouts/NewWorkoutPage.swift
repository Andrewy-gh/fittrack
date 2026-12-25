import SwiftUI

struct NewWorkoutPage: View {
    @Environment(TrainingStore.self) private var store
    @Environment(AppModel.self) private var app
    @Environment(AppRouter.self) private var router
    @Environment(Toaster.self) private var toaster
    @State private var isClearing = false
    @State private var isShowingNote = false
    @State private var error: String?
    private let session = WorkoutSession.shared

    var body: some View {
        let draft = session.draft ?? WorkoutDraft()
        Page(spacing: 20) {
            PageTitle(isChat(draft) ? "Luna workout draft" : "Today's Training") {
                if draft.hasContent {
                    Button { isClearing = true } label: {
                        Label(draft.isGenerated ? "Discard changes" : "Clear", systemImage: "xmark")
                    }
                    .buttonStyle(.fit(.ghost))
                }
            }
            WorkoutClockRow(draft: draft)
            AlertsRow()
            if draft.source == .manual, let note = store.latestNote.value ?? nil { lastNote(note) }
            if case .chat = draft.source, let api = app.account?.api {
                LoggedWeightsSection(draft: draft, api: api)
            }
            WorkoutForm(
                draft: draft, edit: { session.edit($0) },
                openExercise: { router.push(.draftExercise($0)) }, addExercise: { router.push(.chooseExercise) }
            )
            footer(draft)
        }
        .disabled(session.isSaving)
        .toolbar { ToolbarItem(placement: .principal) { Text("") } }
        .onAppear { if session.draft == nil { session.begin(WorkoutDraft()) } }
        .task(id: store.revision) { await store.latestNote.load() }
        .task(id: store.revision) { await store.exercises.load() }
        .task(id: store.revision) { await store.targets.load() }
        .confirmationDialog(
            draft.isGenerated ? "Discard changes?" : "Clear workout draft?",
            isPresented: $isClearing, titleVisibility: .visible
        ) {
            Button(draft.isGenerated ? "Discard changes" : "Clear draft", role: .destructive) {
                session.discard()
                if draft.isGenerated { router.paths[.workouts] = [] } else { session.begin(WorkoutDraft()) }
            }
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text(draft.isGenerated
                 ? "You’ll lose your edits on this device. This won’t remove the original suggestion from your account."
                 : "This removes the current workout draft from this iPhone.")
        }
    }

    private func isChat(_ draft: WorkoutDraft) -> Bool {
        if case .chat = draft.source { true } else { false }
    }

    private func lastNote(_ note: NewWorkoutContext.Note) -> some View {
        DisclosureGroup(isExpanded: $isShowingNote) {
            VStack(alignment: .leading, spacing: 4) {
                Text(workoutDayText(note.date, note.dateIntent)).font(.caption).foregroundStyle(.faint)
                Text(note.note).font(.subheadline)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 10)
        } label: {
            Text(isShowingNote ? "Hide last workout note" : "Show last workout note").font(.subheadline)
        }
        .foregroundStyle(.ink)
        .tint(.faint)
        .card(12)
    }

    @ViewBuilder private func footer(_ draft: WorkoutDraft) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if let message = session.storageError ?? error { ErrorText(message) }
            if let active = draft.clock?.active, let name = draft.exercise(active.exercise)?.name {
                HStack {
                    Text("Finish your set in \(name) before saving.").caption()
                    Spacer()
                    Button("Cancel set") { session.edit { $0.cancelSet() } }.buttonStyle(.fit(.ghost))
                }
            } else if !draft.exercises.isEmpty, let hint = draft.saveError(at: .now) {
                Text(hint).caption()
            }
            Button(session.isSaving ? "Saving…" : "Save") { Task { await save() } }
                .buttonStyle(.fit(.primary, large: true, fullWidth: true))
                .disabled(session.isSaving || draft.saveError(at: .now) != nil)
        }
    }

    private func save() async {
        error = nil
        let source = session.draft?.source ?? .manual
        // A retry must describe the same workout, so the clock stops first.
        if source != .manual, session.draft?.clock?.isPaused == false {
            session.edit { $0.clock?.togglePause(at: .now) }
        }
        do {
            try await session.save { request, _ in
                switch source {
                case .chat(let conversation, let run):
                    guard let chat = app.account?.chat else { throw APIError.sessionExpired }
                    try await chat.log(request, conversation: conversation, run: run)
                    store.changed()
                case .manual, .assistant:
                    try await store.change { try await $0.create(request) }
                }
            }
            toaster.show("Workout saved successfully")
            router.paths[.workouts] = []
            if case .chat = source { router.tab = .chat }
        } catch let failure as APIError where (400..<500).contains(failure.status) {
            switch source {
            case .chat where [404, 409].contains(failure.status):
                error = "This Luna draft is no longer available. Open the latest draft from chat."
            case .assistant where failure.status == 409:
                error = """
                    This draft has already been saved or removed. Your edits are still here. \
                    Check Workouts before discarding them.
                    """
            default:
                error = failure.message
            }
        } catch {
            self.error = """
                Couldn’t confirm the save. Your edits are still here. \
                Check Workouts before saving again to avoid logging it twice.
                """
        }
    }
}

// MARK: Clock

/// Elapsed workout time, redrawn once a second only where the digits are.
struct ElapsedText: View {
    let clock: WorkoutClock

    var body: some View {
        TimelineView(.periodic(from: clock.origin, by: clock.isPaused ? 3_600 : 1)) { context in
            Text(clockText(clock.elapsed(at: context.date))).monospacedDigit()
        }
    }
}

struct PauseButton: View {
    let clock: WorkoutClock

    var body: some View {
        Button { WorkoutSession.shared.edit { $0.clock?.togglePause(at: .now) } } label: {
            Image(systemName: clock.isPaused ? "play" : "pause").frame(width: 14)
        }
        .buttonStyle(.fit(.secondary))
        .accessibilityLabel(clock.isPaused ? "Resume workout" : "Pause workout")
    }
}

private struct WorkoutClockRow: View {
    let draft: WorkoutDraft
    @State private var isEditing = false
    @State private var isResetting = false
    private let session = WorkoutSession.shared

    var body: some View {
        FlowLayout(spacing: 10) {
            if let clock = draft.clock {
                HStack(spacing: 7) {
                    Image(systemName: "clock")
                    ElapsedText(clock: clock)
                }
                .frame(minHeight: 38)
                PauseButton(clock: clock)
                if clock.isPaused {
                    Button("Edit time") { isEditing = true }.buttonStyle(.fit(.ghost))
                    Button("Reset timer") { isResetting = true }.buttonStyle(.fit(.ghost))
                }
            } else {
                Button { session.edit { $0.clock = WorkoutClock(origin: .now) } } label: {
                    Label("Start timer", systemImage: "play")
                }
                .buttonStyle(.fit(.outline))
            }
        }
        .foregroundStyle(.ink)
        .sheet(isPresented: $isEditing) {
            if let clock = draft.clock { EditTimeSheet(clock: clock) }
        }
        .confirmationDialog("Reset workout timer?", isPresented: $isResetting, titleVisibility: .visible) {
            Button("Reset timer", role: .destructive) { session.edit { $0.clock = nil } }
        } message: {
            Text("""
                Completed sets and recorded rest times will stay. Any current rest timer will stop. \
                Workout time will only count from your next start.
                """)
        }
    }
}

private struct EditTimeSheet: View {
    let clock: WorkoutClock
    @Environment(\.dismiss) private var dismiss
    @State private var minutes = ""
    @State private var seconds = ""

    private var total: Int? {
        guard let minutes = Int(minutes.nonEmpty ?? "0"), let seconds = Int(seconds.nonEmpty ?? "0"),
              minutes >= 0, (0..<60).contains(seconds), minutes <= maximumSeconds / 60 else { return nil }
        let total = minutes * 60 + seconds
        return total <= maximumSeconds ? total : nil
    }

    var body: some View {
        FitSheet(title: "Edit workout time", detail: "Correct the total before you resume or save. 0:00 resets the timer.") {
            HStack(alignment: .bottom, spacing: 12) {
                LabeledField(label: "Minutes", text: $minutes, keyboard: .numberPad)
                LabeledField(label: "Seconds", text: $seconds, keyboard: .numberPad)
            }
            if total == nil { ErrorText("Enter a time up to 10080:00, with seconds from 0 to 59.") }
            Button("Save time") {
                guard let total else { return }
                WorkoutSession.shared.edit {
                    if total == 0 { $0.clock = nil } else { $0.clock?.setElapsed(Double(total)) }
                }
                dismiss()
            }
            .buttonStyle(.fit(.primary, fullWidth: true)).disabled(total == nil)
        }
        .onAppear {
            let elapsed = Int(clock.elapsed(at: .now))
            minutes = "\(elapsed / 60)"
            seconds = String(format: "%02d", elapsed % 60)
        }
    }
}

/// The per-device alert switch, with a way into the full settings.
private struct AlertsRow: View {
    @Environment(AppRouter.self) private var router
    private let alerts = AlertCenter.shared

    var body: some View {
        HStack(spacing: 10) {
            Button { router.push(.alerts) } label: {
                HStack(spacing: 10) {
                    Image(systemName: alerts.isActive ? "bell" : "bell.slash")
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 5) {
                            Text("Timer alerts").font(.subheadline.weight(.medium))
                            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(.faint)
                        }
                        Text(alerts.isDenied ? "Off in iPhone Settings" : alerts.settings.summary)
                            .font(.caption).foregroundStyle(.faint)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.row)
            .accessibilityHint("Opens alert settings")
            Toggle("Timer alerts", isOn: Binding { alerts.settings.enabled && !alerts.isDenied } set: { isOn in
                alerts.update { $0.enabled = isOn }
                if isOn, alerts.isDenied { router.push(.alerts) }
                if isOn, alerts.needsPermission { Task { await alerts.requestPermission() } }
            })
            .labelsHidden().tint(.brand)
        }
        .foregroundStyle(.ink)
    }
}
