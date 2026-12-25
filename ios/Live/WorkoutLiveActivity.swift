import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct WorkoutLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: SetActivity.self) { context in
            LockScreenTimer(state: context.state, isOver: context.isStale)
                .activityBackgroundTint(Color(white: 0.07).opacity(0.96))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let state = context.state
            let isOver = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(state.heading(isOver: isOver)).font(.caption).foregroundStyle(state.accent)
                        Text(state.exercise).font(.headline).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    TimerText(state: state, isOver: isOver)
                        .font(.title2.weight(.semibold))
                        .foregroundStyle(state.accent)
                        .frame(maxWidth: 90, alignment: .trailing)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 8) {
                        Text("\(state.set) · \(state.effort)")
                            .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        TimerButtons(state: state)
                    }
                }
            } compactLeading: {
                Image(systemName: state.symbol).foregroundStyle(state.accent)
            } compactTrailing: {
                TimerText(state: state, isOver: isOver)
                    .foregroundStyle(state.accent)
                    .frame(maxWidth: 52)
            } minimal: {
                Image(systemName: state.symbol).foregroundStyle(state.accent)
            }
            .keylineTint(state.accent)
        }
    }
}

private struct LockScreenTimer: View {
    let state: SetActivity.ContentState
    let isOver: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Label(state.heading(isOver: isOver), systemImage: state.symbol)
                        .font(.caption.weight(.semibold)).foregroundStyle(state.accent)
                    Text(state.exercise).font(.headline).lineLimit(1)
                    Text("\(state.set) · \(state.effort)")
                        .font(.subheadline).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
                }
                Spacer(minLength: 0)
                TimerText(state: state, isOver: isOver)
                    .font(.system(size: 34, weight: .semibold))
                    .foregroundStyle(state.accent)
                    .frame(maxWidth: 120, alignment: .trailing)
            }
            if case let .resting(since, target) = state.phase, target > since, !isOver {
                ProgressView(timerInterval: since...target, countsDown: true) {} currentValueLabel: {}
                    .tint(state.accent)
            }
            TimerButtons(state: state)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .foregroundStyle(.white)
    }
}

private struct TimerText: View {
    let state: SetActivity.ContentState
    let isOver: Bool

    var body: some View {
        Group {
            switch state.phase {
            case .working(let since, _):
                Text(since, style: .timer)
            case .resting(let since, let target):
                // The activity goes stale at the target, which redraws it here
                // as time over target without waking the app.
                if isOver || target <= since {
                    Text("+\(Text(target, style: .timer))")
                } else {
                    Text(timerInterval: since...target, countsDown: true)
                }
            case .paused:
                Image(systemName: "pause.fill")
            }
        }
        .monospacedDigit()
        .multilineTextAlignment(.trailing)
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }
}

private struct TimerButtons: View {
    let state: SetActivity.ContentState

    var body: some View {
        switch state.phase {
        case .working:
            Button(intent: AdvanceSetIntent(token: state.token)) {
                Label("Finish \(state.noun)", systemImage: "stop.fill").prominent(.white, .black)
            }
            .buttonStyle(.plain)
        case .resting:
            HStack(spacing: 8) {
                step(-state.step)
                if state.canStart {
                    Button(intent: AdvanceSetIntent(token: state.token)) {
                        Label("Start \(state.noun)", systemImage: "play.fill").prominent(.fitPrimary, .white)
                    }
                    .buttonStyle(.plain)
                } else {
                    // Tapping anywhere else opens the app, where the set can be filled in.
                    Text("Open to set reps").prominent(.white.opacity(0.12), .white)
                }
                step(state.step)
            }
        case .paused:
            Text("Workout paused").font(.subheadline).foregroundStyle(.white.opacity(0.7))
        }
    }

    private func step(_ seconds: Int) -> some View {
        Button(intent: AdjustRestIntent(token: state.token, seconds: seconds)) {
            Text(seconds < 0 ? "−\(-seconds)s" : "+\(seconds)s")
                .font(.subheadline.weight(.semibold))
                .frame(width: 58, height: 42)
                .background(.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(seconds < 0 ? "Remove \(-seconds) seconds" : "Add \(seconds) seconds")
    }
}

private extension View {
    func prominent(_ background: Color, _ foreground: Color) -> some View {
        font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .foregroundStyle(foreground)
            .frame(maxWidth: .infinity, minHeight: 42)
            .background(background, in: RoundedRectangle(cornerRadius: 12))
    }
}

private extension SetActivity.ContentState {
    var symbol: String {
        switch phase {
        case .working: "dumbbell.fill"
        case .resting: "timer"
        case .paused: "pause.fill"
        }
    }

    var accent: Color {
        switch phase {
        case .working: .fitBrand
        case .resting: .fitRest
        case .paused: .white
        }
    }

    func heading(isOver: Bool) -> String {
        switch phase {
        case .working: "Working"
        case .resting: isOver ? "Rest over" : "Resting"
        case .paused: "Paused"
        }
    }
}

private extension Color {
    static let fitPrimary = Color(red: 0xCF / 255, green: 0, blue: 0x46 / 255)
    static let fitBrand = Color(red: 1, green: 0x2D / 255, blue: 0x55 / 255)
    static let fitRest = Color(red: 0, green: 0xD4 / 255, blue: 0x92 / 255)
}
