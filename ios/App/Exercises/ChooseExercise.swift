import SwiftUI

struct ExerciseChoice {
    let name: String
    var catalogID: String?
}

/// Adds an exercise to the workout being logged.
struct ChooseExerciseRoute: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        ChooseExercisePage { choice in
            let id = WorkoutSession.shared.addExercise(choice)
            // Going back from the exercise should reach the workout, not this list.
            if let id { router.show(.newWorkout, .draftExercise(id)) }
        }
    }
}

extension WorkoutSession {
    /// The added exercise, or the one already in the workout with that name.
    func addExercise(_ choice: ExerciseChoice) -> UUID? {
        if draft == nil { begin(WorkoutDraft()) }
        edit { $0.add(choice) }
        return draft?.exercises.last { $0.name == choice.name }?.id
    }
}

extension WorkoutDraft {
    mutating func add(_ choice: ExerciseChoice) {
        guard !exercises.contains(where: { $0.name == choice.name }) else { return }
        exercises.append(WorkoutExercise(name: choice.name, catalogID: choice.catalogID))
    }
}

struct ChooseExercisePage: View {
    let onChoose: (ExerciseChoice) -> Void
    @Environment(TrainingStore.self) private var store
    @State private var search = ""
    @State private var isBrowsing = false

    var body: some View {
        let exercises = store.exercises.value ?? []
        let name = search.trimmed
        let matches = name.isEmpty ? exercises : exercises.filter { $0.name.localizedCaseInsensitiveContains(name) }
        let isNew = !name.isEmpty && !exercises.contains { $0.name.caseInsensitiveCompare(name) == .orderedSame }
        Page(spacing: 18) {
            PageTitle("Choose Exercise")
            SearchField(prompt: "Search/add exercises", text: $search)
            if !store.isGuest {
                Button { isBrowsing = true } label: { Label("Browse catalog", systemImage: "books.vertical") }
                    .buttonStyle(.fit(.outline))
            }
            if isNew {
                Button { onChoose(ExerciseChoice(name: name)) } label: {
                    Label("Add “\(name)”", systemImage: "plus").frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.fit(.primary, large: true, fullWidth: true))
                .disabled(name.unicodeScalars.count > workoutTextLimit)
            }
            if !matches.isEmpty {
                RowGroup(items: matches) { exercise in
                    onChoose(ExerciseChoice(name: exercise.name))
                } label: { Text($0.name).fontWeight(.medium) }
            } else if name.isEmpty {
                ResourceView(resource: store.exercises) { _ in
                    Placeholder(text: "No exercises yet. Type a name to add your first one.")
                }
            }
        }
        .task(id: store.revision) { await store.exercises.load() }
        .sheet(isPresented: $isBrowsing) {
            CatalogSheet(title: "Exercise Catalog") { entry in
                isBrowsing = false
                // A name that is already saved keeps its own classification.
                let known = exercises.contains { $0.name == entry.name }
                onChoose(ExerciseChoice(name: entry.name, catalogID: known ? nil : entry.id))
            }
        }
    }
}

struct SearchField: View {
    let prompt: String
    @Binding var text: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(.faint)
            TextField(prompt, text: $text).autocorrectionDisabled().submitLabel(.done)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.faint) }
                    .accessibilityLabel("Clear search")
            }
        }
        .foregroundStyle(.ink)
        .input()
    }
}

/// One card holding a row per item, separated by hairlines.
struct RowGroup<Item: Identifiable, Label: View>: View {
    let items: [Item]
    let action: (Item) -> Void
    @ViewBuilder let label: (Item) -> Label

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        LazyVStack(spacing: 0) {
            ForEach(items) { item in
                Button { action(item) } label: {
                    HStack {
                        label(item).multilineTextAlignment(.leading)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.faint)
                    }
                    .foregroundStyle(.ink)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 54)
                }
                .buttonStyle(.row)
                Divider().overlay(.line)
            }
        }
        .background(.card)
        .clipShape(shape)
        .overlay { shape.strokeBorder(.line) }
    }
}

/// The reviewed exercise catalog, searchable by name, equipment or muscle.
struct CatalogSheet: View {
    let title: String
    var detail: String?
    let onSelect: (CatalogEntry) -> Void
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let detail { Text(detail).caption() }
                    SearchField(prompt: "Search name, equipment or muscle", text: $search)
                    if let catalog = app.account?.catalog {
                        ResourceView(resource: catalog) { entries in
                            CatalogList(entries: entries, search: search, onSelect: onSelect)
                        }
                    }
                }
                .padding(16)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(.page)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .task { await app.account?.catalog.load() }
    }
}

struct CatalogList: View {
    let entries: [CatalogEntry]
    let search: String
    let onSelect: (CatalogEntry) -> Void

    var body: some View {
        let query = search.trimmed.lowercased()
        let matches = query.isEmpty ? entries : entries.filter { $0.searchText.contains(query) }
        if matches.isEmpty {
            Placeholder(text: "No catalog matches. You can keep a custom exercise unclassified.")
        } else {
            LazyVStack(spacing: 10) { ForEach(matches) { CatalogRow(entry: $0, onSelect: onSelect) } }
        }
    }
}

private struct CatalogRow: View {
    let entry: CatalogEntry
    let onSelect: (CatalogEntry) -> Void
    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button { withAnimation(.snappy) { isExpanded.toggle() } } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.faint)
                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                        Text(entry.name).font(.subheadline.weight(.medium)).multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint(isExpanded ? "Hides details" : "Shows details")
                Button { onSelect(entry) } label: { Image(systemName: "plus") }
                    .buttonStyle(.fit(.outline)).accessibilityLabel("Choose \(entry.name)")
            }
            if isExpanded { CatalogDetails(entry: entry) }
        }
        .foregroundStyle(.ink)
        .card(12)
    }
}

struct CatalogDetails: View {
    let entry: CatalogEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Equipment: \(entry.equipment)")
            Text("Primary: \(entry.primaryMuscles.joined(separator: ", "))")
            Text("Secondary: \(entry.secondaryMuscles.joined(separator: ", ").nonEmpty ?? "None listed")")
        }
        .font(.subheadline)
        .foregroundStyle(.faint)
    }
}

private extension CatalogEntry {
    var searchText: String { ([name, equipment] + primaryMuscles + secondaryMuscles).joined(separator: " ").lowercased() }
}
