import SwiftUI

struct TrainingProfilePage: View {
    let api: APIClient
    @Environment(Toaster.self) private var toaster
    @State private var saved: TrainingProfile?
    @State private var profile = TrainingProfile()
    @State private var minutes = ""
    @State private var loadError: String?
    @State private var saveError: String?
    @State private var isSaving = false

    private static let goals = [
        ("strength", "Strength"), ("hypertrophy", "Hypertrophy"), ("endurance", "Endurance"),
        ("general_fitness", "General fitness"), ("weight_loss", "Weight loss"), ("mobility", "Mobility")
    ]
    private static let levels = ["beginner", "intermediate", "advanced"]
    private static let locations = ["gym", "home", "outdoor", "travel"]

    var body: some View {
        Page {
            PageTitle("Training Profile")
            if saved != nil {
                Text("""
                    FitTrack's AI coach uses this profile to personalize workouts — it fills in your usual setup so you \
                    don't repeat yourself in chat. The AI updates it when you tell it something lasting; you can correct \
                    anything here.
                    """).caption()
                basics
                setup
                movement
                if let saveError { ErrorText(saveError) }
                Button(isSaving ? "Saving..." : "Save") { Task { await save() } }
                    .buttonStyle(.fit(.primary, large: true, fullWidth: true))
                    .disabled(isSaving || edited == saved)
            } else if let loadError {
                Placeholder(text: loadError, action: "Try again") { Task { await load() } }
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            }
        }
        .foregroundStyle(.ink)
        .task { if saved == nil { await load() } }
    }

    private var basics: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Training goals").font(.subheadline.weight(.medium))
                Text("Select all that apply. Leave unchecked if you have no goals to specify.").caption()
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                    ForEach(Self.goals, id: \.0) { value, label in
                        Toggle(label, isOn: Binding { profile.goals.contains(value) } set: { isOn in
                            if isOn { profile.goals.append(value) } else { profile.goals.removeAll { $0 == value } }
                        })
                        .toggleStyle(.checkbox).font(.subheadline)
                    }
                }
            }
            select("Experience level", $profile.experienceLevel, Self.levels)
            LabeledField(label: "Preferred session duration (minutes)", text: $minutes, keyboard: .numberPad)
            select("Usual training location", $profile.location, Self.locations)
        }
        .card()
    }

    private var setup: some View {
        VStack(alignment: .leading, spacing: 18) {
            TagField(label: "Available equipment", values: $profile.equipment)
            TagField(label: "Exercises to avoid", values: $profile.avoidedExercises)
        }
        .card()
    }

    private var movement: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Movement limitations").font(.subheadline.weight(.medium))
            option("Not specified", isOn: profile.movementLimitations == nil) { profile.movementLimitations = nil }
            option("No known limitations", isOn: hasNoLimitations && !isListing) {
                isListing = false
                profile.movementLimitations = []
            }
            option("I have limitations:", isOn: profile.movementLimitations != nil && (isListing || !hasNoLimitations)) {
                isListing = true
                if profile.movementLimitations == nil { profile.movementLimitations = [] }
            }
            Text("""
                If you choose 'No known limitations', the AI coach will stop asking about injuries before workouts. \
                Leave 'Not specified' if you'd rather be asked.
                """).caption()
            if profile.movementLimitations != nil, isListing || !hasNoLimitations {
                TagField(label: "Movement limitation details", values: Binding {
                    profile.movementLimitations ?? []
                } set: { profile.movementLimitations = $0 })
            }
        }
        .card()
    }

    /// Choosing the list before adding to it must not read as having none.
    @State private var isListing = false
    private var hasNoLimitations: Bool { profile.movementLimitations?.isEmpty == true }

    private func option(_ label: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label { Text(label) } icon: {
                Image(systemName: isOn ? "largecircle.fill.circle" : "circle").foregroundStyle(isOn ? .brandText : .faint)
            }
            .font(.subheadline)
            .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private func select(_ label: String, _ value: Binding<String?>, _ options: [String]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.subheadline.weight(.medium))
            Menu {
                Picker(label, selection: value) {
                    Text("Not set").tag(String?.none)
                    ForEach(options, id: \.self) { Text($0.capitalized).tag(String?.some($0)) }
                }
            } label: { SelectLabel(text: value.wrappedValue?.capitalized ?? "Not set", fullWidth: true) }
        }
    }

    private var edited: TrainingProfile? {
        var next = profile
        next.primaryGoal = profile.goals.first
        next.sessionMinutes = Int(minutes.trimmed)
        let isUnreadable = next.sessionMinutes == nil && !minutes.trimmed.isEmpty
        if isUnreadable || (isListing && hasNoLimitations) { return nil }
        return next
    }

    private func show(_ next: TrainingProfile) {
        saved = next
        profile = next
        minutes = next.sessionMinutes.map(String.init) ?? ""
        isListing = false
    }

    private func load() async {
        do {
            var next: TrainingProfile = try await api.get("training-profile")
            if next.goals.isEmpty, let goal = next.primaryGoal { next.goals = [goal] }
            show(next)
        } catch {
            loadError = error.message(or: "Could not load your training profile.")
        }
    }

    private func save() async {
        if isListing, hasNoLimitations {
            saveError = "Add at least one limitation, or choose another option."
            return
        }
        if let text = minutes.trimmed.nonEmpty, !(Int(text).map { (10...240).contains($0) } ?? false) {
            saveError = "Enter a duration from 10 to 240 minutes."
            return
        }
        guard let edited else { return }
        isSaving = true
        saveError = nil
        defer { isSaving = false }
        do {
            show(try await api.send(.put, "training-profile", body: edited))
            toaster.show("Training profile saved")
        } catch {
            saveError = error.message(or: "Could not save training profile.")
        }
    }
}

private struct TagField: View {
    let label: String
    @Binding var values: [String]
    @State private var text = ""
    @FocusState private var isFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            LabeledField(label: label, text: $text, prompt: "Type and press return")
                .focused($isFocused).submitLabel(.done).onSubmit(add)
                .onChange(of: isFocused) { if !isFocused { add() } }
            FlowLayout {
                ForEach(values, id: \.self) { value in
                    Button { values.removeAll { $0 == value } } label: {
                        HStack(spacing: 6) {
                            Text(value).lineLimit(1)
                            Image(systemName: "xmark").font(.caption2.weight(.semibold)).foregroundStyle(.faint)
                        }
                    }
                    .buttonStyle(.fit(.secondary))
                    .accessibilityLabel("Remove \(value)")
                }
            }
        }
    }

    private func add() {
        let value = String(text.trimmed.prefix(120))
        text = ""
        guard !value.isEmpty, values.count < 20,
              !values.contains(where: { $0.caseInsensitiveCompare(value) == .orderedSame }) else { return }
        values.append(value)
    }
}
