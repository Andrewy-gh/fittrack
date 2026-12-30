import SwiftUI

struct ExercisesPage: View {
    @Environment(TrainingStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var search = ""
    private struct NewExercise: Identifiable {
        let id = UUID()
        let search: String
    }

    @State private var newExercise: NewExercise?
    @State private var added: ExerciseSummary?

    var body: some View {
        Page(spacing: 18, refresh: { await store.exercises.load(force: true) }) {
            PageTitle("Exercises") {
                Button { newExercise = NewExercise(search: search.trimmed) } label: {
                    Label("New Exercise", systemImage: "plus")
                }
                .buttonStyle(.fit(.primary))
            }
            SearchField(prompt: "Search exercises", text: $search)
            if let added {
                AdaptiveRow {
                    Text("Added \(added.name)").fontWeight(.medium)
                    Button("Add another") { newExercise = NewExercise(search: "") }.buttonStyle(.fit(.outline))
                }
                .card()
            }
            ResourceView(resource: store.exercises) { exercises in
                let query = search.trimmed
                let matches = query.isEmpty ? exercises : exercises.filter { $0.name.localizedCaseInsensitiveContains(query) }
                if matches.isEmpty {
                    Placeholder(text: exercises.isEmpty
                                ? "No exercises yet. Add one here or while logging a workout."
                                : "No exercises match “\(query)”.")
                } else {
                    RowGroup(items: matches) { router.push(.exercise($0.id)) } label: { Text($0.name).fontWeight(.medium) }
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task(id: store.revision) { await store.exercises.load() }
        .onDisappear { added = nil }
        .sheet(item: $newExercise) { draft in
            AddExerciseSheet(search: draft.search) { exercise, isNew in
                search = ExerciseAddition.visibleSearch(search, afterSaving: exercise.name)
                added = isNew ? exercise : nil
                newExercise = nil
                if !isNew { router.push(.exercise(exercise.id)) }
            }
        }
    }
}

private struct AddExerciseSheet: View {
    @State var search: String
    let finish: (ExerciseSummary, Bool) -> Void
    @Environment(AppModel.self) private var app
    @Environment(TrainingStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var failure: String?
    @State private var pending: (exercise: ExerciseSummary, entry: CatalogEntry)?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let pending {
                        Text("Saved \(pending.exercise.name). Couldn’t link its catalog entry.")
                        CatalogDetails(entry: pending.entry)
                        Button("Retry link") { retry(pending.exercise, pending.entry) }
                            .buttonStyle(.fit(.primary))
                        Button("Return to list") { finish(pending.exercise, true) }
                    } else {
                        SearchField(prompt: "Name, equipment or muscle", text: $search)
                            .onChange(of: search) { failure = nil }
                        if let failure { ErrorText(failure) }
                        ResourceView(resource: store.exercises) { exercises in
                            choices(exercises)
                        }
                    }
                }
                .padding(16)
                .disabled(saving)
            }
            .overlay { if saving { ProgressView("Saving…").card() } }
            .scrollDismissesKeyboard(.immediately)
            .background(.page)
            .navigationTitle("New Exercise")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if pending == nil { Button("Cancel") { dismiss() }.disabled(saving) }
                }
            }
        }
        .interactiveDismissDisabled(saving || pending != nil)
        .task { await app.account?.catalog.load() }
    }

    @ViewBuilder private func choices(_ exercises: [ExerciseSummary]) -> some View {
        let custom = ExerciseAddition(search)
        if let match = custom.existing(in: exercises) {
            Button("Open \(match.name)") { finish(match, false) }.buttonStyle(.fit(.outline))
        } else if custom.name.unicodeScalars.count > workoutTextLimit {
            ErrorText("Use \(workoutTextLimit) characters or fewer.")
        } else if !custom.name.isEmpty {
            Button("Add custom “\(custom.name)”") { add(custom) }
                .buttonStyle(.fit(.primary, fullWidth: true))
        } else {
            Text("Type a custom name or choose from the catalog.").caption()
        }

        Text(store.isGuest ? "Sample catalog" : "Exercise catalog").font(.headline)
        if let catalog = app.account?.catalog {
            ResourceView(resource: catalog) { entries in
                CatalogList(entries: entries, search: search, onSelect: select)
            }
        } else if store.isGuest {
            CatalogList(entries: GuestStore.sampleCatalog, search: search, onSelect: select)
        }
    }

    private func select(_ entry: CatalogEntry) {
        add(ExerciseAddition(entry.name, catalog: entry))
    }

    private func add(_ addition: ExerciseAddition) {
        guard !saving else { return }
        failure = nil
        saving = true
        Task {
            defer { saving = false }
            do {
                // Refresh before the get-or-create request to protect existing classifications.
                let exercises = try await store.backend.exercises()
                if let match = addition.existing(in: exercises) {
                    store.exercises.set(exercises)
                    finish(match, false)
                    return
                }
                let created = try await store.change { try await $0.createExercise(addition) }
                if let entry = addition.catalog, !store.isGuest {
                    guard created.catalogID == nil else {
                        finish(created, false)
                        return
                    }
                    await link(created, entry)
                } else {
                    finish(created, true)
                }
            } catch {
                failure = error.message(or: "Couldn’t save this exercise. Try again.")
            }
        }
    }

    private func retry(_ exercise: ExerciseSummary, _ entry: CatalogEntry) {
        guard !saving else { return }
        saving = true
        Task {
            defer { saving = false }
            await link(exercise, entry)
        }
    }

    private func link(_ exercise: ExerciseSummary, _ entry: CatalogEntry) async {
        do {
            guard let account = app.account else { throw APIError.sessionExpired }
            let current = try await store.backend.exercise(exercise.id).exercise
            if current.catalog?.id == entry.id {
                finish(exercise, true)
                return
            }
            guard current.catalog == nil && current.muscles == nil && current.name == exercise.name else {
                // Another client has modified this exercise. Keep its current classification.
                store.changed()
                finish(exercise, false)
                return
            }
            try await store.change { _ in
                try await account.api.perform(.put, "exercises/\(exercise.id)/catalog", body: ["catalog_id": entry.id])
            }
            finish(exercise, true)
        } catch {
            pending = (exercise, entry)
        }
    }
}

struct ExerciseNameSheet: View {
    let title: String
    let detail: String
    let action: String
    @State var name = ""
    let save: (String) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var isSaving = false
    @State private var error: String?
    @FocusState private var isFocused: Bool

    var body: some View {
        FitSheet(title: title, detail: detail) {
            LabeledField(label: "Name", text: $name, error: error).focused($isFocused).submitLabel(.done).onSubmit(submit)
            Button(isSaving ? "Saving…" : action, action: submit)
                .buttonStyle(.fit(.primary, fullWidth: true))
                .disabled(isSaving || name.trimmed.isEmpty || name.trimmed.unicodeScalars.count > workoutTextLimit)
        }
        .onAppear { isFocused = true }
    }

    private func submit() {
        guard !isSaving, !name.trimmed.isEmpty else { return }
        isSaving = true
        Task {
            defer { isSaving = false }
            do {
                try await save(name.trimmed)
                dismiss()
            } catch {
                self.error = error.message(or: "Couldn’t save this exercise. Try again.")
            }
        }
    }
}
