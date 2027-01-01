import SwiftUI

struct ExerciseDetailPage: View {
    let id: Int
    @Environment(TrainingStore.self) private var store
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var isRenaming = false
    @State private var isDeleting = false

    var body: some View {
        let resource = store.exercise(id)
        Page(refresh: { await resource.load(force: true) }) {
            ResourceView(resource: resource) { detail in
                PageTitle(detail.exercise.name) {
                    HStack(spacing: 8) {
                        Button("Edit") { isRenaming = true }.buttonStyle(.fit(.outline))
                        Button("Delete") { isDeleting = true }.buttonStyle(.fit(.destructiveOutline))
                    }
                }
                if !store.isGuest {
                    ClassificationCard(id: id, entry: detail.exercise.catalog)
                    MusclesCard(exercise: detail.exercise)
                } else if let entry = detail.exercise.catalog {
                    CatalogDetails(entry: entry).card()
                }
                HistoricalCard(exercise: detail.exercise)
                GoalCard(id: id, name: detail.exercise.name)
                StatGrid(stats: stats(detail.sets))
                ExerciseProgress(id: id)
                ExerciseHistory(sets: detail.sets)
            }
        }
        .task(id: store.revision) { await resource.load() }
        .sheet(isPresented: $isRenaming) {
            ExerciseNameSheet(
                title: "Edit Exercise", detail: "Update the name of your exercise. The name must be unique.",
                action: "Save", name: resource.value?.exercise.name ?? ""
            ) { name in
                try await store.change { try await $0.renameExercise(id, to: name) }
                toaster.show("Exercise updated")
            }
        }
        .confirmationDialog("Are you absolutely sure?", isPresented: $isDeleting, titleVisibility: .visible) {
            Button("Delete Exercise", role: .destructive) { Task { await delete() } }
        } message: {
            Text("""
                This action cannot be undone. This will permanently delete this exercise \
                and all associated sets from your training history.
                """)
        }
    }

    private func delete() async {
        do {
            try await store.change { try await $0.deleteExercise(id) }
            toaster.show("Exercise deleted")
            dismiss()
        } catch {
            toaster.show(error.message(or: "Couldn’t delete this exercise. Try again."), isError: true)
        }
    }

    private func stats(_ sets: [LoggedSet]) -> [Stat] {
        let weights = sets.map { $0.weight ?? 0 }, volumes = sets.map(\.volume)
        let number = Double(max(1, sets.count))
        return [
            Stat(label: "Total Sets", icon: "number", value: "\(sets.count)"),
            Stat(label: "Workouts", icon: "calendar", value: "\(Set(sets.map(\.workoutID)).count)"),
            Stat(label: "Average Weight", icon: "scalemass", value: "\(weightText(weights.reduce(0, +) / number)) lb"),
            Stat(label: "Max Weight", icon: "chart.line.uptrend.xyaxis", value: "\(weightText(weights.max() ?? 0)) lb"),
            Stat(label: "Avg. Volume", icon: "chart.bar", value: weightText((volumes.reduce(0, +) / number).rounded())),
            Stat(label: "Max Volume", icon: "waveform.path.ecg", value: weightText(volumes.max() ?? 0))
        ]
    }
}

private struct ExerciseHistory: View {
    let sets: [LoggedSet]
    @Environment(AppRouter.self) private var router
    @State private var query = WorkoutListQuery()

    var body: some View {
        let groups = Dictionary(grouping: sets, by: \.workoutID)
        let workouts = groups.compactMap { id, sets in
            sets.first.map {
                WorkoutSummary(id: id, date: $0.workoutDate, dateIntent: $0.dateIntent, notes: $0.notes, focus: $0.focus)
            }
        }
        let page = query.page(of: workouts)
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                SectionTitle("Workouts")
                Spacer()
                Button { query.ascending.toggle() } label: {
                    Label(query.ascending ? "Ascending" : "Descending", systemImage: query.ascending ? "arrow.up" : "arrow.down")
                }
                .buttonStyle(.fit(.ghost))
            }
            if workouts.isEmpty { Placeholder(text: "No sets logged yet.") }
            ForEach(page.workouts) { workout in
                VStack(alignment: .leading, spacing: 12) {
                    Button { router.push(.workout(workout.id)) } label: {
                        HStack {
                            Text(workoutDayText(workout.date, workout.dateIntent)).font(.headline)
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.faint)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.row)
                    if let notes = workout.notes?.nonEmpty { Text(notes).caption() }
                    SetTable(sets: (groups[workout.id] ?? []).sorted {
                        ($0.exerciseOrder ?? 0, $0.setOrder ?? 0, $0.id) < ($1.exerciseOrder ?? 0, $1.setOrder ?? 0, $1.id)
                    })
                }
                .foregroundStyle(.ink)
                .card()
            }
            if page.total > 10 { Pager(page: page, query: $query) }
        }
    }
}

// MARK: Cards

private struct ClassificationCard: View {
    let id: Int
    let entry: CatalogEntry?
    @Environment(AppModel.self) private var app
    @Environment(TrainingStore.self) private var store
    @State private var isChoosing = false
    @AccessibilityFocusState private var classifyFocused: Bool
    private let saveError = "Could not save classification. Please try again."
    private var feedback: ClassificationFeedback.State? { store.classificationFeedback[id] }

    var body: some View {
        let clearID = feedback == .cleared ? id : nil
        VStack(alignment: .leading, spacing: 12) {
            Text("Classification").font(.headline)
            if let entry {
                VStack(alignment: .leading, spacing: 3) {
                    Text(entry.name).font(.subheadline)
                    Text("Equipment: \(entry.equipment)").caption()
                }
            } else {
                Text("Unclassified").caption()
            }
            AdaptiveRow {
                Button(entry == nil ? "Classify exercise" : "Change classification") { isChoosing = true }
                    .buttonStyle(.fit(.outline))
                    .accessibilityFocused($classifyFocused)
                    .task(id: clearID) {
                        guard let clearID else { return }
                        // Let the enabled trigger replace Clear before requesting focus.
                        await Task.yield()
                        guard !Task.isCancelled, let detail = store.exercise(clearID).value else { return }
                        let unclassified = entry == nil && detail.exercise.catalog == nil
                        guard store.classificationFeedback.consumeClear(clearID, isUnclassified: unclassified) else { return }
                        classifyFocused = true
                        var message = AttributedString("Classification cleared.")
                        message.accessibilitySpeechAnnouncementPriority = .high
                        AccessibilityNotification.Announcement(message).post()
                    }
                if entry != nil { Button("Clear") { save("") }.buttonStyle(.fit(.ghost)) }
            }
            .disabled(feedback == .saving)
            if feedback == .failed { ErrorText(saveError) }
        }
        .foregroundStyle(.ink)
        .card()
        .sheet(isPresented: $isChoosing) {
            CatalogSheet(title: "Classify exercise", detail: "Choose a match. Your name and history stay the same.") { entry in
                isChoosing = false
                save(entry.id)
            }
        }
    }

    private func save(_ catalogID: String) {
        guard store.classificationFeedback.begin(id) else { return }
        Task {
            do {
                guard let api = app.account?.api else { throw APIError.sessionExpired }
                try await api.perform(.put, "exercises/\(id)/catalog", body: ["catalog_id": catalogID])
                if catalogID.isEmpty {
                    // Publish the acknowledged clear before invalidating for a fresh load.
                    let resource = store.exercise(id)
                    if var detail = resource.value {
                        detail.exercise.catalog = nil
                        resource.set(detail)
                    }
                    if var summaries = store.exercises.value, let index = summaries.firstIndex(where: { $0.id == id }) {
                        summaries[index].catalogID = nil
                        store.exercises.set(summaries)
                    }
                }
                store.changed()
                store.classificationFeedback.succeeded(id, catalogID: catalogID)
            } catch {
                store.classificationFeedback.failed(id)
                AccessibilityNotification.Announcement(saveError).post()
            }
        }
    }
}

private struct HistoricalCard: View {
    let exercise: ExerciseDetail.Info
    @Environment(AppRouter.self) private var router
    @State private var isEditing = false

    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 5) {
                Text("Historical 1RM").eyebrow()
                Text(exercise.historical1RM.map { "\(weightText($0)) lb" } ?? "—").font(.title2.weight(.semibold))
                detail
            }
            Spacer()
            Button("Set") { isEditing = true }.buttonStyle(.fit(.outline))
        }
        .foregroundStyle(.ink)
        .card()
        .sheet(isPresented: $isEditing) { HistoricalSheet(exercise: exercise) }
    }

    @ViewBuilder private var detail: some View {
        if exercise.historical1RM != nil {
            let updated = exercise.historicalUpdatedAt.map {
                "Updated \($0.formatted(.dateTime.month(.twoDigits).day(.twoDigits).year()))"
            } ?? "Set"
            if let workout = exercise.historicalWorkoutID {
                Button { router.push(.workout(workout)) } label: {
                    Text("\(updated) • ") + Text("Workout \(workout)").underline()
                }
                .buttonStyle(.plain).font(.caption).foregroundStyle(.faint)
            } else {
                Text("\(updated) • Manual").font(.caption).foregroundStyle(.faint)
            }
        } else {
            Text(exercise.bestE1RM.map { "Not set. Best e1RM: \(weightText($0)) lb" } ?? "Not set yet.")
                .font(.caption).foregroundStyle(.faint)
        }
    }
}

private struct HistoricalSheet: View {
    let exercise: ExerciseDetail.Info
    @Environment(TrainingStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var isSaving = false
    @State private var error: String?

    private var value: Double? {
        Double(text.trimmed.replacingOccurrences(of: ",", with: ".")).flatMap { (0...999_999).contains($0) ? $0 : nil }
    }

    var body: some View {
        FitSheet(title: "Historical 1RM", detail: "Your reference max, used for intensity in progress charts.") {
            LabeledField(label: "Manual 1RM (lb)", text: $text, keyboard: .decimalPad, error: error)
            Button(isSaving ? "Saving…" : "Save") {
                run { [value] in try await store.change { try await $0.setHistorical1RM(value, for: exercise.id) } }
            }
            .buttonStyle(.fit(.primary, fullWidth: true))
            .disabled(isSaving || (value == nil && !text.trimmed.isEmpty))
            Button("Use Best") { run { try await store.change { try await $0.recomputeHistorical1RM(exercise.id) } } }
                .buttonStyle(.fit(.outline, fullWidth: true))
                .disabled(isSaving || exercise.bestE1RM == nil)
        }
        .onAppear { text = exercise.historical1RM.map { $0.formatted(.number.grouping(.never)) } ?? "" }
    }

    private func run(_ action: @escaping () async throws -> Void) {
        isSaving = true
        Task {
            defer { isSaving = false }
            do {
                try await action()
                dismiss()
            } catch {
                self.error = error.message(or: "Couldn’t save your 1RM. Try again.")
            }
        }
    }
}

private struct GoalCard: View {
    let id: Int
    let name: String
    @Environment(TrainingStore.self) private var store
    @State private var isEditing = false

    var body: some View {
        let target = store.target(for: id)
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 5) {
                Label("Simple goals", systemImage: "target").eyebrow()
                Text(target?.summary ?? "No goal set").font(.title2.weight(.semibold))
                Text(store.isGuest
                     ? "Saved on this device only. Sign in to sync goals across devices."
                     : target?.summary == nil
                         ? "New goals sync to your account."
                         : "Saved to your account. Only assistants with profile access can read these goals.")
                    .font(.caption).foregroundStyle(.faint)
            }
            Spacer()
            Button(target?.summary == nil ? "Set" : "Edit") { isEditing = true }
                .buttonStyle(.fit(.outline)).disabled(store.targets.value == nil)
        }
        .foregroundStyle(.ink)
        .card()
        .task(id: store.revision) { await store.targets.load() }
        .sheet(isPresented: $isEditing) { GoalSheet(id: id, name: name, target: target ?? ExerciseTarget()) }
    }
}

private struct GoalSheet: View {
    let id: Int
    let name: String
    let target: ExerciseTarget
    @Environment(TrainingStore.self) private var store
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var unit = "lb"
    @State private var weight = ""
    @State private var reps = ""
    @State private var frequency = ""
    @State private var isSaving = false
    @State private var error: String?

    var body: some View {
        FitSheet(title: "Goals for \(name)", detail: "Leave a field empty to clear it.") {
            Picker("Unit", selection: $unit) {
                Text("lb").tag("lb")
                Text("kg").tag("kg")
            }
            .pickerStyle(.segmented)
            LabeledField(label: "Target Weight (\(unit))", text: $weight, keyboard: .decimalPad)
            LabeledField(label: "Target Reps", text: $reps, keyboard: .numberPad)
            LabeledField(label: "Weekly Frequency", text: $frequency, keyboard: .numberPad)
            if let error { ErrorText(error) }
            Button(isSaving ? "Saving…" : store.isGuest ? "Save goal" : "Save to account") { Task { await save() } }
                .buttonStyle(.fit(.primary, fullWidth: true)).disabled(isSaving)
        }
        .onAppear {
            unit = target.unit ?? "lb"
            weight = target.weight.map { $0.formatted(.number.grouping(.never)) } ?? ""
            reps = target.reps.map(String.init) ?? ""
            frequency = target.frequency.map(String.init) ?? ""
        }
    }

    private func save() async {
        let next = ExerciseTarget(
            weight: Double(weight.trimmed.replacingOccurrences(of: ",", with: ".")), unit: unit,
            reps: Int(reps.trimmed), frequency: Int(frequency.trimmed), version: target.version ?? 0
        )
        guard (next.weight == nil) == weight.trimmed.isEmpty, (next.reps == nil) == reps.trimmed.isEmpty,
              (next.frequency == nil) == frequency.trimmed.isEmpty,
              [next.weight ?? 1, Double(next.reps ?? 1), Double(next.frequency ?? 1)].allSatisfy({ $0 > 0 && $0 <= 1e6 }) else {
            error = "Enter numbers above zero."
            return
        }
        isSaving = true
        defer { isSaving = false }
        do {
            try await store.change { try await $0.saveTarget(next, for: id) }
            toaster.show("Goal saved")
            dismiss()
        } catch {
            self.error = "Couldn't save this version. Check your connection and reopen the editor if the goal changed."
        }
    }
}
