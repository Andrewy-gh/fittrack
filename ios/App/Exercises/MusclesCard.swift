import SwiftUI

private let saveError = "Could not save muscles. Please try again."

private func names(_ muscles: [String]) -> String {
    guard let first = muscles.first else { return "None" }
    return first.prefix(1).uppercased() + muscles.joined(separator: ", ").dropFirst()
}

struct MusclesCard: View {
    let exercise: ExerciseDetail.Info
    @Environment(AppModel.self) private var app
    @Environment(TrainingStore.self) private var store
    @State private var editing = false
    @AccessibilityFocusState private var editFocused: Bool

    private var saving: Bool { store.muscleWrites[exercise.id] == .saving }
    private var failed: Bool { store.muscleWrites[exercise.id] == .failed }

    var body: some View {
        let shown = exercise.muscles ?? exercise.catalog?.muscles
        VStack(alignment: .leading, spacing: 12) {
            Text("Muscles worked").font(.headline)
            if let shown {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Primary: \(names(shown.primary))")
                    Text("Secondary: \(names(shown.secondary))")
                    if exercise.muscles != nil {
                        Text("Chosen by you").caption()
                    } else if let entry = exercise.catalog {
                        Text("From the catalog: \(entry.name)").caption()
                    }
                }
                .font(.subheadline)
            } else {
                Text("No muscles chosen").caption()
            }
            AdaptiveRow {
                Button {
                    guard !saving else { return }
                    store.muscleWrites[exercise.id] = nil
                    editing = true
                } label: {
                    Text(shown == nil ? "Choose muscles" : "Edit muscles").frame(minHeight: 44)
                }
                .buttonStyle(.fit(.outline))
                .accessibilityFocused($editFocused)
                if exercise.muscles != nil {
                    Button { save(ExerciseMuscles()) } label: {
                        Text(exercise.catalog == nil ? "Clear muscles" : "Reset to catalog").frame(minHeight: 44)
                    }
                    .buttonStyle(.fit(.ghost))
                }
            }
            .disabled(saving)
            if failed && !editing { ErrorText(saveError) }
        }
        .foregroundStyle(.ink)
        .card()
        .sheet(isPresented: $editing, onDismiss: announceReset) {
            MusclePicker(name: exercise.name, draft: shown ?? ExerciseMuscles(), saving: saving, failed: failed) {
                save($0.payload(for: exercise.catalog))
            }
            .interactiveDismissDisabled(saving)
        }
        .onChange(of: store.muscleWrites[exercise.id], initial: true) {
            // The card that started a reset may have been replaced. Wait for
            // the sheet to dismiss before moving focus back to its trigger.
            if store.muscleWrites[exercise.id] == .reset {
                if editing { editing = false } else { announceReset() }
            }
        }
        .onChange(of: editing) {
            if !editing && failed { store.muscleWrites[exercise.id] = nil }
        }
    }

    private func announceReset() {
        guard store.muscleWrites[exercise.id] == .reset else { return }
        store.muscleWrites[exercise.id] = nil
        editFocused = true
        var result = AttributedString(exercise.catalog == nil ? "Muscles cleared." : "Muscles reset to catalog.")
        result.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(result).post()
    }

    private func save(_ body: ExerciseMuscles) {
        guard !saving else { return }
        store.muscleWrites[exercise.id] = .saving
        Task {
            do {
                guard let api = app.account?.api else { throw APIError.sessionExpired }
                try await api.perform(.put, "exercises/\(exercise.id)/muscles", body: body)
                let resource = store.exercise(exercise.id)
                if var detail = resource.value {
                    detail.exercise.muscles = body.canSave ? body : nil
                    // The PUT acknowledges both lists. Cancel older loads and let
                    // the normal cache lifetime govern the next read.
                    resource.set(detail)
                }
                store.muscleWrites[exercise.id] = body.canSave ? nil : .reset
                if body.canSave { editing = false }
            } catch {
                store.muscleWrites[exercise.id] = .failed
                AccessibilityNotification.Announcement(saveError).post()
            }
        }
    }
}

private struct MusclePicker: View {
    typealias Role = ExerciseMuscles.Role
    let name: String
    @State var draft: ExerciseMuscles
    let saving: Bool
    let failed: Bool
    let save: (ExerciseMuscles) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    @State private var role = Role.primary
    @State private var moved = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button("Cancel") { dismiss() }.buttonStyle(.fit(.ghost, large: true))
                Spacer(minLength: 0)
                if !size.isAccessibilitySize { title.lineLimit(1).minimumScaleFactor(0.75) }
                Spacer(minLength: 0)
                Button("Save") { save(draft) }
                    .buttonStyle(.fit(.primary, large: true))
                    .disabled(!draft.canSave)
            }
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .padding(.trailing, 16)
            .padding(.vertical, 10)

            if !size.isAccessibilitySize { roleSwitch.padding(.horizontal, 16) }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if size.isAccessibilitySize {
                        title
                        roleSwitch
                        ForEach(ExerciseMuscles.regions, id: \.0) { region in
                            Text(region.0).font(.headline).accessibilityAddTraits(.isHeader)
                            ForEach(region.1, id: \.self) { choice($0) }
                        }
                    } else {
                        FlowLayout(spacing: 6) {
                            ForEach(ExerciseMuscles.labels, id: \.self) { choice($0) }
                        }
                    }
                }
                .padding(16)
            }
            Divider()
            footer
        }
        .foregroundStyle(.ink)
        .presentationBackground(Color.card)
        .disabled(saving)
    }

    private var title: some View {
        VStack(spacing: 2) {
            Text("Muscles worked").font(.headline).accessibilityAddTraits(.isHeader)
            Text(name).font(.caption).foregroundStyle(.faint)
        }
    }

    private var roleSwitch: some View {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout(spacing: 4))
        return layout {
            ForEach(Role.allCases, id: \.self) { option in
                let count = option == .primary ? draft.primary.count : draft.secondary.count
                Button {
                    role = option
                    moved = ""
                } label: {
                    HStack(spacing: 6) {
                        mark(option)
                        Text("\(option.rawValue.capitalized) (\(count))")
                            .font(.subheadline.weight(role == option ? .bold : .regular))
                            .lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background {
                        if role == option {
                            RoundedRectangle(cornerRadius: 9)
                                .fill(Color(light: 0xFFFFFF, dark: 0x48484A))
                                .shadow(color: .black.opacity(0.14), radius: 2, y: 1)
                        }
                    }
                }
                .buttonStyle(.row)
                .accessibilityAddTraits(role == option ? .isSelected : [])
            }
        }
        .padding(4)
        .background(.wash, in: .rect(cornerRadius: 12))
    }

    private func mark(_ assigned: Role?, inverted: Bool = false) -> some View {
        Text(assigned == .primary ? "P" : "S")
            .font(.system(size: 12, weight: .bold))
            .foregroundStyle(inverted ? Color.brand : .white)
            .opacity(assigned == nil ? 0 : 1)
            .frame(width: 20, height: 20)
            .background(assigned == nil ? Color.clear : inverted ? .white : .brand, in: Circle())
            .overlay { if assigned == nil { Circle().strokeBorder(.faint, lineWidth: 1.5) } }
            .accessibilityHidden(true)
    }

    private func choice(_ muscle: String) -> some View {
        let hint = ["traps": "top of back", "lats": "sides of back",
                    "adductors": "inner thigh", "abductors": "outer hip"][muscle]
        let label = names([muscle])
        let assigned = draft.role(of: muscle)
        let stacked = size.isAccessibilitySize
        let shape = RoundedRectangle(cornerRadius: stacked ? 12 : 22)
        let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 4))
        return Button {
            draft.toggle(muscle, as: role)
            moved = assigned != nil && assigned != role ? "\(label) moved to \(role.rawValue)." : ""
            if !moved.isEmpty { AccessibilityNotification.Announcement(moved).post() }
        } label: {
            HStack(spacing: 6) {
                mark(assigned, inverted: assigned == .primary)
                layout {
                    Text(label).font(.subheadline)
                    if let hint {
                        Text(hint).font(.caption).foregroundStyle(assigned == nil ? Color.faint : assigned == .primary ? .white : .ink)
                    }
                }
                if stacked { Spacer(minLength: 0) }
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(assigned == .primary ? Color.white : .ink)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .frame(minHeight: 44)
            .background(Color.brand.opacity(assigned == .primary ? 1 : assigned == .secondary ? 0.15 : 0), in: shape)
            .overlay { shape.strokeBorder(assigned == nil ? Color.faint.opacity(0.6) : assigned == .primary ? .brand : .brandText) }
        }
        .buttonStyle(.row)
        .accessibilityLabel(label + (hint.map { ", " + $0 } ?? ""))
        .accessibilityValue(assigned?.rawValue ?? "Unassigned")
        .accessibilityAddTraits(assigned == role ? .isSelected : [])
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("**Primary:** \(names(draft.primary))").lineLimit(1)
            Text("**Secondary:** \(names(draft.secondary))").lineLimit(1)
            Text(saving ? "Saving…" : draft.canSave ? (moved.nonEmpty ?? " ") : "Choose a primary muscle to save.")
                .lineLimit(2, reservesSpace: true)
            if failed { ErrorText(saveError) }
        }
        .font(.subheadline)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 8)
    }
}
