import SwiftUI

struct ExercisesPage: View {
    @Environment(TrainingStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var search = ""
    @State private var isCreating = false

    var body: some View {
        Page(spacing: 18, refresh: { await store.exercises.load(force: true) }) {
            PageTitle("Exercises") {
                Button { isCreating = true } label: { Label("New Exercise", systemImage: "plus") }.buttonStyle(.fit(.primary))
            }
            SearchField(prompt: "Search exercises", text: $search)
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
        .sheet(isPresented: $isCreating) {
            ExerciseNameSheet(title: "New Exercise", detail: "Add an exercise to your list.", action: "Create") { name in
                let created = try await store.change { try await $0.createExercise(name) }
                router.push(.exercise(created.id))
            }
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
