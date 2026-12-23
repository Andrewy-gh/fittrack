import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct WorkoutLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SetActivity.self) { context in
            let state = context.state
            let plan = context.attributes
            VStack(spacing: 7) {
                HStack {
                    Label("FitTrack", systemImage: "dumbbell.fill")
                        .foregroundStyle(accent(state))
                    Spacer()
                    Text("Set \(state.setNumber) of \(plan.setCount)")
                        .foregroundStyle(.white.opacity(0.8))
                }
                .font(.subheadline.weight(.medium))
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(plan.exercise).font(.title3.bold()).lineLimit(1)
                        Text(plan.prescription).font(.subheadline).foregroundStyle(.white.opacity(0.8))
                    }
                    Spacer(minLength: 4)
                    VStack(alignment: .trailing, spacing: 0) {
                        Text(state.working ? "Work" : "Rest").font(.caption)
                        clock(state)
                            .font(.title.bold())
                            .frame(width: 105)
                            .multilineTextAlignment(.trailing)
                    }
                }
                action(state)
            }
            .padding(.horizontal, 17)
            .padding(.vertical, 10)
            .foregroundStyle(.white)
            .activityBackgroundTint(Color(red: 0.065, green: 0.06, blue: 0.095).opacity(0.96))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            // ActivityConfiguration also requires these presentations on notched iPhones.
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(context.attributes.exercise).font(.headline).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    clock(state).frame(width: 82).multilineTextAlignment(.trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    action(state)
                }
            } compactLeading: {
                Image(systemName: state.working ? "dumbbell.fill" : "timer").foregroundStyle(accent(state))
            } compactTrailing: {
                clock(state).frame(width: 52).multilineTextAlignment(.trailing)
            } minimal: {
                Image(systemName: state.working ? "dumbbell.fill" : "timer").foregroundStyle(accent(state))
            }
        }
    }

    private func accent(_ state: SetActivity.ContentState) -> Color {
        state.working ? .mint : Color(red: 1, green: 0.39, blue: 0.59)
    }

    private func clock(_ state: SetActivity.ContentState) -> some View {
        Group {
            if let deadline = state.restDeadline {
                // iOS draws this range down to zero without waking the app.
                Text(timerInterval: state.started...deadline, countsDown: true)
            } else {
                Text(state.started, style: .timer)
            }
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.65)
    }

    private func action(_ state: SetActivity.ContentState) -> some View {
        Button(intent: AdvanceSetIntent(token: state.token)) {
            Label(state.working ? "Finish Set" : "Start Set",
                  systemImage: state.working ? "stop.fill" : "play.fill")
                .font(.headline)
                .foregroundStyle(.black)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(state.working ? Color.white : accent(state), in: Capsule())
        }
        .buttonStyle(.plain)
    }
}
