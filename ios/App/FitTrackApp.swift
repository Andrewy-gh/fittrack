import SwiftUI
import UIKit
import UserNotifications

@main
struct FitTrackApp: App {
    @UIApplicationDelegateAdaptor(RestAlerts.self) private var alerts
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            WorkoutView(session: .shared)
                .preferredColorScheme(.dark)
                .tint(.fitPink)
                .task(id: scenePhase) {
                    if scenePhase == .active {
                        await WorkoutSession.shared.refresh()
                    }
                }
        }
    }
}

private extension Color {
    static let fitPink = Color(red: 1, green: 0.39, blue: 0.59)
}

private struct WorkoutView: View {
    @ObservedObject var session: WorkoutSession
    @State private var editing = false
    @State private var confirmingReset = false
    @Environment(\.openURL) private var openURL

    private var workout: Workout { session.workout }

    var body: some View {
        let current = workout
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(current.plan.exercise)
                            .font(.largeTitle.bold())
                            .fixedSize(horizontal: false, vertical: true)
                        Text("\(current.plan.prescription)  ·  \(current.plan.sets) sets  ·  \(current.plan.restSeconds)s rest")
                            .foregroundStyle(.secondary)
                    }
                    timer(current)
                    notices
                    if !current.completed.isEmpty { history(current) }
                }
                .padding(20)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Label("FitTrack", systemImage: "dumbbell.fill")
                        .labelStyle(.titleAndIcon)
                        .font(.headline)
                        .foregroundStyle(Color.fitPink)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if current.inProgress {
                        Button("Reset", role: .destructive) { confirmingReset = true }
                    } else if current.phase == .ready {
                        Button("Edit plan") { editing = true }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .bottom) {
                primaryButton(current)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .background(.bar)
            }
            .sheet(isPresented: $editing) {
                PlanEditor(plan: current.plan) { plan in
                    Task { await session.reset(plan: plan) }
                }
            }
            .confirmationDialog("Discard this workout?", isPresented: $confirmingReset, titleVisibility: .visible) {
                Button("Discard workout", role: .destructive) {
                    Task { await session.reset(plan: current.plan) }
                }
            } message: {
                Text("This clears the sets, Lock Screen timer and rest alert.")
            }
        }
    }

    private func timer(_ current: Workout) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { tick in
            VStack(spacing: 10) {
                switch current.phase {
                case .ready:
                    Text("Set 1 of \(current.plan.sets)").font(.headline)
                    digits("0:00")
                    Text("Ready to start")
                case .working(let start):
                    Text("Set \(current.setNumber) of \(current.plan.sets) · Work").font(.headline)
                    digits(duration(Int(tick.date.timeIntervalSince(start)))).foregroundStyle(.mint)
                    Text(current.plan.prescription)
                case .resting(let start, let deadline):
                    let left = Int(ceil(deadline.timeIntervalSince(tick.date)))
                    Text(left > 0 ? "Rest" : "Rest over").font(.headline)
                    digits(duration(left)).foregroundStyle(Color.fitPink)
                    Text("Rested \(duration(Int(tick.date.timeIntervalSince(start)))) · Next: set \(current.setNumber)")
                case .complete:
                    Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundStyle(.mint)
                    Text("Exercise complete").font(.title2.bold())
                    Text("\(current.completed.count) sets finished")
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 26)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 24))
        }
    }

    private func digits(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 76, weight: .semibold, design: .rounded))
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.55)
    }

    @ViewBuilder
    private var notices: some View {
        if session.authorization == .notDetermined {
            Button {
                Task { await session.enableAlerts() }
            } label: {
                Label("Enable rest alerts", systemImage: "bell.badge")
                    .frame(minHeight: 44)
            }
        } else if session.authorization == .denied {
            Button("Rest alerts off · Open Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
        }
        if let error = session.saveError { Text(error).foregroundStyle(.orange) }
        if let error = session.alertError { Text(error).foregroundStyle(.orange) }
        if let error = session.activityError { Text(error).foregroundStyle(.orange) }
    }

    private func history(_ current: Workout) -> some View {
        Grid(horizontalSpacing: 12, verticalSpacing: 12) {
            GridRow {
                Text("Set").gridColumnAlignment(.leading)
                Text("Work").gridColumnAlignment(.trailing)
                Text("Rest").gridColumnAlignment(.trailing)
            }
            .foregroundStyle(.secondary)
            ForEach(current.completed.indices, id: \.self) { index in
                let set = current.completed[index]
                Divider()
                GridRow {
                    Text("\(index + 1)").frame(maxWidth: .infinity, alignment: .leading)
                    Text(duration(set.work))
                    Text(set.rest.map(duration) ?? "—").frame(minWidth: 80, alignment: .trailing)
                }
            }
        }
        .monospacedDigit()
    }

    private func duration(_ seconds: Int) -> String {
        let value = max(0, seconds)
        return String(format: "%d:%02d", value / 60, value % 60)
    }

    private func primaryButton(_ current: Workout) -> some View {
        let working: Bool
        if case .working = current.phase { working = true } else { working = false }
        let done = current.phase == .complete
        return Button {
            Task {
                if done {
                    await session.reset(plan: current.plan)
                } else {
                    await session.advance(token: current.token)
                }
            }
        } label: {
            Label(done ? "New Workout" : working ? "Finish Set" : "Start Set",
                  systemImage: done ? "arrow.clockwise" : working ? "stop.fill" : "play.fill")
                .font(.title3.bold())
                .frame(maxWidth: .infinity, minHeight: 58)
                .background(working ? Color.white : Color.fitPink, in: Capsule())
                .foregroundStyle(.black)
        }
        .buttonStyle(.plain)
    }
}

private struct PlanEditor: View {
    @State var plan: Plan
    let save: (Plan) -> Void
    @Environment(\.dismiss) private var dismiss

    private var name: String { String(plan.exercise.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60)) }

    var body: some View {
        NavigationStack {
            Form {
                Section("Exercise") {
                    TextField("Exercise name", text: $plan.exercise)
                    LabeledContent("Weight (lb)") {
                        TextField("Pounds", value: $plan.pounds, format: .number)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                    }
                    Stepper("Reps: \(plan.reps)", value: $plan.reps, in: 1...100)
                    Stepper("Sets: \(plan.sets)", value: $plan.sets, in: 1...20)
                }
                Section {
                    Picker("Rest", selection: $plan.restSeconds) {
                        ForEach([10, 15, 30, 45, 60, 90, 120, 150, 180, 240, 300], id: \.self) { seconds in
                            Text("\(seconds) seconds").tag(seconds)
                        }
                    }
                } footer: {
                    Text("Rest starts when you finish a set. Only Start Set begins the next one.")
                }
            }
            .navigationTitle("Edit plan")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        plan.exercise = name
                        save(plan)
                        dismiss()
                    }
                    .disabled(name.isEmpty || !(0...5000).contains(plan.pounds))
                }
            }
        }
    }
}
