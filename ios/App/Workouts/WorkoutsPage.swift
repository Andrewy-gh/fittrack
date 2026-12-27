import SwiftUI

struct WorkoutsPage: View {
    @Environment(TrainingStore.self) private var store
    @Environment(AppModel.self) private var app
    @Environment(AppRouter.self) private var router
    @State private var query = WorkoutListQuery()
    @State private var isRenaming = false

    var body: some View {
        Page(refresh: refresh) {
            PageTitle("Workouts") {
                Button { router.push(.newWorkout) } label: { Label("New Workout", systemImage: "plus") }
                    .buttonStyle(.fit(.primary))
            }
            if let drafts = app.account?.assistantDrafts {
                AssistantDraftsSection(drafts: drafts, logged: store.workouts.value ?? [])
            }
            ResourceView(resource: store.workouts) { workouts in
                StatGrid(stats: stats(workouts))
                list(workouts)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task(id: store.revision) { await store.workouts.load() }
        .task(id: store.revision) { await app.account?.assistantDrafts.load() }
        .sheet(isPresented: $isRenaming) { RenameFocusSheet(workouts: store.workouts.value ?? []) }
    }

    private func refresh() async {
        async let drafts: Void? = app.account?.assistantDrafts.load(force: true)
        await store.workouts.load(force: true)
        _ = await drafts
    }

    private func stats(_ workouts: [WorkoutSummary]) -> [Stat] {
        let summary = WorkoutConsistency(workouts)
        return [
            Stat(label: "Total Workouts", icon: "dumbbell", value: "\(summary.total)"),
            Stat(label: "This Week", icon: "calendar", value: "\(summary.thisWeek)", detail: summary.comparison),
            Stat(label: "Active Days", icon: "chart.bar", value: "\(summary.activeDaysThisMonth)", detail: "This month"),
            Stat(
                label: "Avg / Week", icon: "scalemass", value: weightText(summary.weeklyAverage), detail: "Rolling 8 weeks"
            )
        ]
    }

    @ViewBuilder private func list(_ workouts: [WorkoutSummary]) -> some View {
        let page = query.page(of: workouts)
        VStack(alignment: .leading, spacing: 14) {
            AdaptiveRow {
                SectionTitle("Recent Workouts")
                Spacer(minLength: 0)
                if !store.focuses.isEmpty {
                    Button("Rename focus") { isRenaming = true }.font(.subheadline).foregroundStyle(.faint)
                }
            }
            if workouts.isEmpty {
                Placeholder(text: "No workouts yet. Log your first one.", action: "New Workout") { router.push(.newWorkout) }
            } else {
                filters
                LazyVStack(spacing: 10) {
                    ForEach(page.workouts) { workout in
                        Button { router.push(.workout(workout.id)) } label: { WorkoutRow(workout: workout) }
                            .buttonStyle(.row)
                    }
                }
                if page.total > 10 { Pager(page: page, query: $query) }
            }
        }
    }

    private var filters: some View {
        AdaptiveRow(spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Focus area").eyebrow()
                Menu {
                    Picker("Focus area", selection: $query.focus) {
                        Text("All Focus Areas").tag(String?.none)
                        ForEach(store.focuses, id: \.self) { Text($0).tag(String?.some($0)) }
                    }
                } label: {
                    SelectLabel(text: query.focus ?? "All Focus Areas")
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Sort order").eyebrow()
                Button { query.ascending.toggle() } label: {
                    Label(
                        query.ascending ? "Ascending" : "Descending",
                        systemImage: query.ascending ? "arrow.up" : "arrow.down"
                    )
                }
                .buttonStyle(.fit(.ghost))
            }
        }
        .onChange(of: query.focus) { query.page = 1 }
        .onChange(of: query.ascending) { query.page = 1 }
    }
}

struct WorkoutRow: View {
    let workout: WorkoutSummary

    var body: some View {
        AdaptiveRow(spacing: 10) {
            if let focus = workout.focus?.nonEmpty { Text(focus).font(.subheadline.weight(.semibold)) }
            Spacer(minLength: 0)
            Text([
                workoutDayText(workout.date, workout.dateIntent), workoutTimeText(workout.date, workout.dateIntent)
            ].compactMap { $0 }.joined(separator: " • "))
                .font(.footnote).foregroundStyle(.faint)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.faint)
        }
        .multilineTextAlignment(.leading)
        .card(12)
    }
}

struct Pager: View {
    let page: WorkoutListQuery.Page
    @Binding var query: WorkoutListQuery

    var body: some View {
        VStack(spacing: 12) {
            AdaptiveRow {
                Text("Show")
                Menu {
                    Picker("Per page", selection: $query.pageSize) {
                        ForEach([10, 20, 50], id: \.self) { Text("\($0)").tag($0) }
                    }
                } label: { SelectLabel(text: "\(query.pageSize)") }
                Text("per page")
            }
            if page.count > 1 {
                HStack(spacing: 16) {
                    step("chevron.left", "Previous page", to: page.number - 1).disabled(page.number <= 1)
                    Text("Page \(page.number) of \(page.count)").monospacedDigit()
                    step("chevron.right", "Next page", to: page.number + 1).disabled(page.number >= page.count)
                }
            }
        }
        .font(.footnote)
        .foregroundStyle(.faint)
        .frame(maxWidth: .infinity)
        .onChange(of: query.pageSize) { query.page = 1 }
    }

    private func step(_ icon: String, _ label: String, to number: Int) -> some View {
        Button { query.page = number } label: { Image(systemName: icon) }
            .buttonStyle(.fit(.outline)).accessibilityLabel(label)
    }
}

private struct RenameFocusSheet: View {
    let workouts: [WorkoutSummary]
    @Environment(TrainingStore.self) private var store
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var source = ""
    @State private var name = ""
    @State private var isReviewing = false
    @State private var isSaving = false
    @State private var error: String?

    private var destination: String { name.trimmed }
    private var affected: Int { workouts.filter { $0.focus == source }.count }
    private var isMerge: Bool { store.focuses.contains(destination) }

    var body: some View {
        FitSheet(title: "Rename focus", detail: "Update a focus on every workout that uses it.") {
            if isReviewing {
                Text("Change “\(source)” to “\(destination)” on \(count(affected, "saved workout"))?")
                if let error { ErrorText(error) }
                Button(isSaving ? "Saving…" : isMerge ? "Confirm merge" : "Confirm rename") { Task { await save() } }
                    .buttonStyle(.fit(.primary, fullWidth: true)).disabled(isSaving)
                Button("Back") { isReviewing = false }
                    .buttonStyle(.fit(.outline, fullWidth: true)).disabled(isSaving)
            } else {
                select("Saved focus", selection: $source, options: store.focuses)
                select("Rename or merge into", selection: $name, options: store.focuses.filter { $0 != source })
                LabeledField(label: "New name", text: $name)
                Button("Review changes") { isReviewing = true }
                    .buttonStyle(.fit(.primary, fullWidth: true))
                    .disabled(source.isEmpty || destination.isEmpty || destination == source
                              || destination.unicodeScalars.count > workoutTextLimit)
            }
        }
        .onAppear { if source.isEmpty { source = store.focuses.first ?? "" } }
    }

    private func select(_ label: String, selection: Binding<String>, options: [String]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.subheadline.weight(.medium))
            Menu {
                Picker(label, selection: selection) { ForEach(options, id: \.self) { Text($0).tag($0) } }
            } label: {
                SelectLabel(text: options.contains(selection.wrappedValue) ? selection.wrappedValue : "New name", fullWidth: true)
            }
        }
    }

    private func save() async {
        isSaving = true
        defer { isSaving = false }
        do {
            try await store.change { try await $0.renameFocus(source, to: destination, expecting: affected) }
            toaster.show("Workout focus updated")
            dismiss()
        } catch {
            self.error = "Could not confirm the change. Check your saved workouts and review the count again."
        }
    }
}
