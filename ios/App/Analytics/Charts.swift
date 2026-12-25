import Charts
import SwiftUI

/// A bar chart that opens on the latest dates and scrolls back through the rest.
struct TrainingChart: View {
    let points: [ChartPoint]
    let range: ChartRange
    let unit: ExerciseMetric.Unit
    var onOpen: ((ChartPoint) -> Void)?
    @State private var selected: Date?
    @State private var position = Date.now

    var body: some View {
        let chosen = selected.flatMap { date in points.last { $0.date <= range.start(of: date) } }.flatMap { $0.value > 0 ? $0 : nil }
        VStack(alignment: .leading, spacing: 8) {
            summary(chosen).frame(minHeight: 40, alignment: .topLeading)
            Chart(points) { point in
                BarMark(x: .value("Date", point.date, unit: range.bucket), y: .value("Value", point.value), width: .ratio(0.62))
                    .foregroundStyle(chosen == nil || chosen?.date == point.date ? Color.brandText : Color.brandText.opacity(0.35))
                    .cornerRadius(3)
                    .accessibilityLabel(dateText(point.date))
                    .accessibilityValue(chartValueText(point.value, unit))
            }
            .chartXAxis {
                AxisMarks(values: .automatic(desiredCount: 5)) { value in
                    AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5, dash: [3, 3])).foregroundStyle(Color.line)
                    AxisValueLabel { if let date = value.as(Date.self) { Text(axisText(date)).foregroundStyle(.faint) } }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { value in
                    AxisGridLine(stroke: StrokeStyle(lineWidth: 0.5, dash: [3, 3])).foregroundStyle(Color.line)
                    AxisValueLabel {
                        if let number = value.as(Double.self) {
                            Text(number.formatted(.number.notation(.compactName))).foregroundStyle(.faint)
                        }
                    }
                }
            }
            .chartScrollableAxes(.horizontal)
            .chartXVisibleDomain(length: visibleLength)
            .chartScrollPosition(x: $position)
            .chartXSelection(value: $selected)
            .frame(height: 230)
        }
        .onAppear(perform: showLatest)
        .onChange(of: range) { showLatest() }
        .onChange(of: points.count) { showLatest() }
        .sensoryFeedback(.selection, trigger: chosen?.date)
    }

    @ViewBuilder private func summary(_ point: ChartPoint?) -> some View {
        if let point {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(chartValueText(point.value, unit)).font(.headline).monospacedDigit()
                    Text([dateText(point.date), point.focus].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.faint).lineLimit(1)
                }
                Spacer()
                if point.workoutID != nil, let onOpen {
                    Button("Open workout") { onOpen(point) }.font(.caption.weight(.medium))
                }
            }
            .foregroundStyle(.ink)
        } else {
            Text("Touch and hold a bar for its value.").font(.caption).foregroundStyle(.faint)
        }
    }

    private var visibleLength: TimeInterval {
        let day: TimeInterval = 86_400
        switch range.bucket {
        case .month: return Double(range.visibleBars) * 30.5 * day
        case .weekOfYear: return Double(range.visibleBars) * 7 * day
        default: return Double(range.visibleBars) * day
        }
    }

    private func showLatest() {
        selected = nil
        let last = points.last?.date ?? .now
        let end = trainingCalendar.date(byAdding: range.bucket, value: 1, to: last) ?? last
        position = end.addingTimeInterval(-visibleLength)
    }

    private func axisText(_ date: Date) -> String {
        range == .year ? date.formatted(.dateTime.month(.abbreviated)) : date.formatted(.dateTime.month(.abbreviated).day())
    }

    private func dateText(_ date: Date) -> String {
        switch range.bucket {
        case .month: date.formatted(.dateTime.month(.wide).year())
        case .weekOfYear: "Week of \(date.formatted(.dateTime.month(.abbreviated).day().year()))"
        default: date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().year())
        }
    }
}

/// The five progress charts for one exercise, a page at a time.
struct ExerciseProgress: View {
    let id: Int
    var showsTitle = true
    @Environment(TrainingStore.self) private var store
    @Environment(AppRouter.self) private var router
    @State private var range = ChartRange.month
    @State private var metric = ExerciseMetric.bestStrength

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if showsTitle { SectionTitle("Progress") }
            RangePicker(range: $range)
            ResourceView(resource: store.metrics(id)) { points in
                if points.isEmpty {
                    Placeholder(text: "No working sets yet for this exercise.")
                } else if points.allSatisfy({ ($0.volume ?? 0) == 0 && ($0.bestE1RM ?? 0) == 0 }) {
                    Placeholder(text: "Add weight to your working sets to see these charts.")
                } else {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(metric.title).font(.headline).foregroundStyle(.ink)
                        Text(metric.detail).caption()
                    }
                    TrainingChart(points: metric.chart(points, range: range), range: range, unit: metric.unit) { point in
                        if let workout = point.workoutID { router.push(.workout(workout)) }
                    }
                    pager
                }
            }
        }
        .task(id: store.revision) { await store.metrics(id).load() }
    }

    private var pager: some View {
        HStack(spacing: 24) {
            step(-1, "chevron.left", "Previous graph")
            Text("Graph \(metric.rawValue + 1) of \(ExerciseMetric.allCases.count)").caption().monospacedDigit()
            step(1, "chevron.right", "Next graph")
        }
        .frame(maxWidth: .infinity)
    }

    private func step(_ change: Int, _ icon: String, _ label: String) -> some View {
        let next = ExerciseMetric(rawValue: metric.rawValue + change)
        return Button { if let next { metric = next } } label: {
            Image(systemName: icon).font(.subheadline.weight(.semibold)).frame(width: 40, height: 40)
                .background(.card, in: Circle()).overlay { Circle().strokeBorder(.line) }
        }
        .foregroundStyle(.ink).disabled(next == nil).opacity(next == nil ? 0.4 : 1).accessibilityLabel(label)
    }
}
