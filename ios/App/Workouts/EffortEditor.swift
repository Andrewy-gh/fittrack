import SwiftUI

/// Edits what one set is. The timer records how long it takes.
struct EffortEditor: View {
    let title: String
    var detail = "Choose what to track. The timer records the work."
    @State var effort: Effort
    /// Work time to correct, for a set that has already been timed.
    var seconds: Int?
    let action: String
    /// Untimed sets are always strength sets.
    var locksKind = false
    var onRemove: (() -> Void)?
    let onSave: (Effort, Int?) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var weight = ""
    @State private var reps = ""
    @State private var carryTarget = ""
    @State private var hands = ""
    @State private var speed = ""
    @State private var grade = ""
    @State private var distance = ""
    @State private var workSeconds = ""
    @State private var hasError = false
    @FocusState private var isFocused: Bool

    var body: some View {
        FitSheet(title: title, detail: detail) {
            if !locksKind {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Tracking").font(.subheadline.weight(.medium))
                    Menu {
                        Picker("Tracking", selection: $effort.kind) {
                            ForEach(SetTiming.Kind.allCases, id: \.self) { Text($0.label).tag($0) }
                        }
                    } label: { SelectLabel(text: effort.kind.label, fullWidth: true) }
                }
            }
            switch effort.kind {
            case .lift:
                LabeledField(label: "Weight (lb)", text: $weight, keyboard: .decimalPad).focused($isFocused)
                LabeledField(label: "Reps", text: $reps, keyboard: .numberPad)
                Toggle("Warmup", isOn: $effort.warmup).toggleStyle(.checkbox)
            case .carry:
                LabeledField(label: "Weight per hand (lb)", text: $hands, keyboard: .decimalPad)
                if seconds == nil {
                    LabeledField(label: "Carry target (seconds, optional)", text: $carryTarget, keyboard: .numberPad)
                }
                LabeledField(label: "Distance (m, optional)", text: $distance, keyboard: .decimalPad)
            case .cardio:
                LabeledField(label: "Speed (mph, optional)", text: $speed, keyboard: .decimalPad)
                LabeledField(label: "Grade (%, optional)", text: $grade, keyboard: .numbersAndPunctuation)
                LabeledField(label: "Distance (m, optional)", text: $distance, keyboard: .decimalPad)
            }
            if seconds != nil {
                LabeledField(label: "Work time (seconds)", text: $workSeconds, keyboard: .numberPad)
            }
            if hasError { ErrorText("Enter the required measurements.") }
            Button(action, action: save).buttonStyle(.fit(.primary, fullWidth: true))
            if let onRemove {
                Button("Remove Set") {
                    dismiss()
                    onRemove()
                }
                .buttonStyle(.fit(.outline, fullWidth: true))
            }
        }
        .onAppear(perform: fill)
        .onChange(of: effort.kind) { hasError = false }
    }

    private func fill() {
        func text(_ value: Double?) -> String { value.map { $0.formatted(.number.grouping(.never)) } ?? "" }
        weight = text(effort.weight)
        reps = effort.reps > 0 ? "\(effort.reps)" : ""
        carryTarget = effort.carryTarget.map(String.init) ?? ""
        hands = text(effort.poundsPerHand)
        speed = text(effort.speedMph)
        grade = text(effort.gradePercent)
        distance = text(effort.distanceMeters)
        workSeconds = seconds.map(String.init) ?? ""
        if effort.kind == .lift, effort.reps == 0 { isFocused = true }
    }

    private func save() {
        guard let (result, seconds) = parsed() else {
            hasError = true
            return
        }
        // The sheet leaves first, so a permission prompt has somewhere to appear.
        dismiss()
        onSave(result, seconds)
    }

    /// Nil when a field can't be read or a required one is missing.
    private func parsed() -> (Effort, Int?)? {
        var isValid = true
        func number(_ text: String, _ range: ClosedRange<Double>) -> Double? {
            guard let text = text.trimmed.nonEmpty else { return nil }
            // Decimal pads type the separator of the lifter's region.
            guard let value = Double(text.replacingOccurrences(of: ",", with: ".")), range.contains(value) else {
                isValid = false
                return nil
            }
            return (value * 10).rounded() / 10
        }
        func whole(_ text: String, _ range: ClosedRange<Int>) -> Int? {
            guard let text = text.trimmed.nonEmpty else { return nil }
            guard let value = Int(text), range.contains(value) else {
                isValid = false
                return nil
            }
            return value
        }

        var result = effort
        switch effort.kind {
        case .lift:
            result.weight = number(weight, 0...999_999_999.9)
            result.reps = whole(reps, 1...100_000) ?? 0
        case .carry:
            result.poundsPerHand = number(hands, 0...10_000)
            result.distanceMeters = number(distance, 0...1_000_000)
            result.carryTarget = whole(carryTarget, 1...maximumSeconds)
        case .cardio:
            result.speedMph = number(speed, 0...100)
            result.gradePercent = number(grade, -100...100)
            result.distanceMeters = number(distance, 0...1_000_000)
        }
        let work = seconds == nil ? nil : whole(workSeconds, 1...maximumSeconds)
        guard isValid, result.isComplete, (seconds == nil) == (work == nil) else { return nil }
        return (result, work)
    }
}

private extension SetTiming.Kind {
    var label: String {
        switch self {
        case .lift: "Strength · reps"
        case .carry: "Carry · per hand"
        case .cardio: "Cardio · interval"
        }
    }
}
