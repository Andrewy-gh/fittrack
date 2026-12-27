import SwiftUI

typealias EditWorkout = @MainActor ((inout WorkoutDraft) -> Void) -> Void

/// The date, focus, notes and exercise cards shared by a new workout and an edit.
struct WorkoutForm: View {
    let draft: WorkoutDraft
    let edit: EditWorkout
    let openExercise: (UUID) -> Void
    let addExercise: () -> Void
    @Environment(TrainingStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var sheet: Sheet?
    @State private var removing: WorkoutExercise?

    private enum Sheet: String, Identifiable {
        case date, focus, notes, order
        var id: Self { self }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            let fields = typeSize >= .xxLarge
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14))
                : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
            fields {
                field("Date", "calendar", dateText, isPlaceholder: false, isLarge: true) { sheet = .date }
                field(
                    "Workout Focus", "target", draft.focus.trimmed.nonEmpty ?? "Choose a workout focus",
                    isPlaceholder: draft.focus.trimmed.isEmpty
                ) { sheet = .focus }
            }
            .fixedSize(horizontal: false, vertical: true)
            field(
                "Notes", "doc.text",
                draft.notes.nonEmpty ?? "Enter any notes, focus areas, or observations for this workout.",
                isPlaceholder: draft.notes.isEmpty
            ) { sheet = .notes }
        }
        VStack(alignment: .leading, spacing: 14) {
            let heading = typeSize >= .xxLarge
                ? AnyLayout(VStackLayout(alignment: .leading))
                : AnyLayout(HStackLayout(alignment: .top))
            heading {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Exercises").font(.headline).accessibilityAddTraits(.isHeader)
                    Text("Tap an exercise card to manage its sets and details.").caption()
                }
                Spacer(minLength: 0)
                Button { sheet = .order } label: { Label("Edit order", systemImage: "pencil") }
                    .buttonStyle(.fit(.outline))
                    .disabled(draft.exercises.count < 2 || draft.clock?.active != nil)
            }
            ForEach(draft.exercises) { exercise in card(exercise) }
            Button(action: addExercise) { Label("Add Exercise", systemImage: "plus") }
                .buttonStyle(.fit(.outline, large: true, fullWidth: true))
        }
        .foregroundStyle(.ink)
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .date: DateSheet(draft: draft, edit: edit)
            case .focus: FocusSheet(focus: draft.focus) { focus in edit { $0.focus = focus } }
            case .notes: NotesSheet(notes: draft.notes) { notes in edit { $0.notes = notes } }
            case .order: OrderSheet(exercises: draft.exercises) { order in
                edit { draft in draft.exercises.sort { order.firstIndex(of: $0.id)! < order.firstIndex(of: $1.id)! } }
            }
            }
        }
        .confirmationDialog(
            "Remove \(removing?.name ?? "exercise")?",
            isPresented: Binding { removing != nil } set: { if !$0 { removing = nil } },
            titleVisibility: .visible, presenting: removing
        ) { exercise in
            Button("Remove exercise", role: .destructive) { edit { $0.removeExercise(exercise.id) } }
        } message: { exercise in
            Text("This removes \(count(exercise.sets.count, "set")) from this workout.")
        }
    }

    private var dateText: String {
        let day = workoutDay(draft.date, draft.dateIntent)
        let number = trainingCalendar.component(.day, from: day)
        let suffix = (11...13).contains(number) ? "th" : [1: "st", 2: "nd", 3: "rd"][number % 10] ?? "th"
        let month = day.formatted(.dateTime.month(.wide)), year = day.formatted(.dateTime.year())
        return "\(month) \(number)\(suffix), \(year)"
    }

    private func field(
        _ title: String, _ icon: String, _ value: String, isPlaceholder: Bool, isLarge: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                Label { Text(title).foregroundStyle(.ink) } icon: { Image(systemName: icon).foregroundStyle(.brandText) }
                    .font(.subheadline.weight(.semibold))
                Spacer(minLength: 8)
                Text(value)
                    .font(isLarge ? .headline : .footnote.weight(isPlaceholder ? .regular : .medium))
                    .foregroundStyle(isPlaceholder ? .faint : .ink)
                    .multilineTextAlignment(.leading)
                    .lineLimit(title == "Notes" ? 5 : nil)
            }
            .frame(maxWidth: .infinity, minHeight: title == "Notes" ? 70 : 96, maxHeight: .infinity, alignment: .topLeading)
            .card()
        }
        .buttonStyle(.row)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Edits \(title.lowercased())")
    }

    private func card(_ exercise: WorkoutExercise) -> some View {
        let isTimed = exercise.workSeconds > 0
        return ZStack(alignment: .topTrailing) {
            Button { openExercise(exercise.id) } label: {
                VStack(alignment: .leading, spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(exercise.name).font(.subheadline.weight(.semibold)).padding(.trailing, 44)
                        if let goal = store.target(for: store.exerciseID(named: exercise.name))?.summary {
                            Text("Goal: \(goal)").font(.caption).foregroundStyle(.faint)
                        }
                    }
                    HStack {
                        total("\(exercise.sets.count)", exercise.sets.count == 1 ? "Set" : "Sets")
                        Spacer()
                        total(
                            isTimed ? clockText(Double(exercise.workSeconds)) : weightText(exercise.volume),
                            isTimed ? "Work" : "Volume", alignment: .trailing
                        )
                    }
                }
                .multilineTextAlignment(.leading)
                .card()
            }
            .buttonStyle(.row)
            Button { exercise.sets.isEmpty ? edit { $0.removeExercise(exercise.id) } : (removing = exercise) } label: {
                Image(systemName: "trash").font(.subheadline).foregroundStyle(.brandText)
                    .frame(width: 44, height: 44).contentShape(.rect)
            }
            .padding(4)
            .disabled(draft.clock?.active != nil)
            .accessibilityLabel("Remove \(exercise.name)")
        }
    }

    private func total(_ value: String, _ label: String, alignment: HorizontalAlignment = .leading) -> some View {
        VStack(alignment: alignment, spacing: 1) {
            Text(value).font(.title3.weight(.bold)).monospacedDigit()
            Text(label).eyebrow()
        }
    }
}

// MARK: Sheets

private struct DateSheet: View {
    let draft: WorkoutDraft
    let edit: EditWorkout
    @Environment(\.dismiss) private var dismiss
    @State private var day = Date.now

    var body: some View {
        FitSheet(title: "Workout date") {
            DatePicker("Date", selection: $day, displayedComponents: .date)
                .datePickerStyle(.graphical).labelsHidden().tint(.brand)
            Button("Done") {
                save()
                dismiss()
            }
            .buttonStyle(.fit(.primary, fullWidth: true))
        }
        .onAppear { day = workoutDay(draft.date, draft.dateIntent) }
    }

    private func save() {
        let current = workoutDay(draft.date, draft.dateIntent)
        guard !trainingCalendar.isDate(day, inSameDayAs: current) else { return }
        edit {
            $0.date = trainingCalendar.startOfDay(for: day)
            $0.dateIntent = DateIntent(kind: .calendar, date: dayKey(day))
        }
    }
}

private struct FocusSheet: View {
    @State var focus: String
    let save: (String) -> Void
    @Environment(TrainingStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        FitSheet(title: "Workout Focus", detail: "Choose a saved focus or enter a new one.") {
            LabeledField(label: "Focus", text: $focus, prompt: "e.g. Upper Body")
                .submitLabel(.done).onSubmit { finish(focus) }
            let matches = store.focuses.filter { focus.trimmed.isEmpty || $0.localizedCaseInsensitiveContains(focus.trimmed) }
            if !matches.isEmpty {
                FlowLayout {
                    ForEach(matches, id: \.self) { option in
                        Button(option) { finish(option) }.buttonStyle(.fit(.outline))
                    }
                }
            }
            Button("Save focus") { finish(focus) }.buttonStyle(.fit(.primary, fullWidth: true))
            if !focus.isEmpty { Button("Clear focus") { finish("") }.buttonStyle(.fit(.ghost, fullWidth: true)) }
        }
        .task { await store.workouts.load() }
    }

    private func finish(_ value: String) {
        save(value.trimmed)
        dismiss()
    }
}

private struct NotesSheet: View {
    @State var notes: String
    let save: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var isFocused: Bool

    private var remaining: Int { workoutTextLimit - notes.trimmed.unicodeScalars.count }

    var body: some View {
        FitSheet(title: "Notes") {
            TextField("Notes", text: $notes, prompt: Text("Enter any notes…"), axis: .vertical)
                .lineLimit(5...10)
                .padding(.vertical, 10)
                .input(isInvalid: remaining < 0)
                .focused($isFocused)
            Text(remaining < 0 ? "\(-remaining) characters over the limit" : "\(remaining) characters left")
                .font(.caption).foregroundStyle(remaining < 0 ? .danger : .faint).monospacedDigit()
            Button("Done") { dismiss() }.buttonStyle(.fit(.primary, fullWidth: true))
        }
        .onAppear { isFocused = true }
        // Swiping the sheet away keeps the note too.
        .onDisappear { save(notes) }
    }
}

private struct OrderSheet: View {
    @State var exercises: [WorkoutExercise]
    let save: ([UUID]) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(exercises) { Text($0.name) }
                        .onMove { exercises.move(fromOffsets: $0, toOffset: $1) }
                        .listRowBackground(Color.card)
                } footer: {
                    Text("Drag the handle to lock in the exercise order, then save it.")
                }
            }
            .environment(\.editMode, .constant(.active))
            .scrollContentBackground(.hidden)
            .background(.page)
            .navigationTitle("Edit order")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        save(exercises.map(\.id))
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
