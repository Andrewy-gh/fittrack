import SwiftUI

/// A scrolling page with FitTrack's margins and room for the floating bar.
struct Page<Content: View>: View {
    var spacing: CGFloat = 24
    var refresh: (() async -> Void)?
    @ViewBuilder let content: Content
    @Environment(AppRouter.self) private var router

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: spacing) { content }
                .frame(maxWidth: 640, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
        }
        .scrollDismissesKeyboard(.interactively)
        .contentMargins(.bottom, router.barHeight + 16, for: .scrollContent)
        .background(.page)
        // Keeps content from showing behind the status bar on pages without a title bar.
        .safeAreaInset(edge: .top, spacing: 0) { Color.clear.frame(height: 0).background(.page) }
        .modifier(OptionalRefresh(action: refresh))
        .modifier(BarCompaction())
        .toolbarBackground(.page, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct OptionalRefresh: ViewModifier {
    let action: (() async -> Void)?

    func body(content: Content) -> some View {
        if let action { content.refreshable { await action() } } else { content }
    }
}

/// Shrinks the floating bar while scrolling down, as the web app does.
private struct BarCompaction: ViewModifier {
    @Environment(AppRouter.self) private var router

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content.onScrollGeometryChange(for: CGFloat.self) { geometry in
                // Steps, so the bar isn't asked to update on every frame.
                ((geometry.contentOffset.y + geometry.contentInsets.top) / 24).rounded()
            } action: { old, new in
                let isCompact = new > 1 && new > old
                if router.isBarCompact != isCompact { router.isBarCompact = isCompact }
            }
        } else {
            content
        }
    }
}

/// Keep controls together when they fit, otherwise give each the full row.
struct AdaptiveRow<Content: View>: View {
    var spacing: CGFloat = 8
    @ViewBuilder let content: Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: spacing) { content }
            VStack(alignment: .leading, spacing: spacing) { content }
        }
    }
}

struct PageTitle<Trailing: View>: View {
    let title: String
    @ViewBuilder let trailing: Trailing

    init(_ title: String, @ViewBuilder trailing: () -> Trailing = { EmptyView() }) {
        self.title = title
        self.trailing = trailing()
    }

    var body: some View {
        AdaptiveRow(spacing: 12) {
            Text(title)
                .font(.system(size: 30, weight: .bold))
                .minimumScaleFactor(0.7)
                .lineLimit(2)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            trailing
        }
        .foregroundStyle(.ink)
    }
}

struct SectionTitle: View {
    let title: String
    var detail: String?

    init(_ title: String, detail: String? = nil) {
        self.title = title
        self.detail = detail
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.title2.weight(.semibold)).foregroundStyle(.ink).accessibilityAddTraits(.isHeader)
            if let detail { Text(detail).caption() }
        }
    }
}

struct Badge: View {
    let text: String

    var body: some View {
        Text(text.uppercased())
            .font(.caption2.weight(.semibold))
            .kerning(0.4)
            .lineLimit(1)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(.wash, in: Capsule())
            .overlay { Capsule().strokeBorder(.line) }
            .foregroundStyle(.ink)
            .accessibilityLabel(text)
    }
}

struct Stat: Identifiable {
    let label: String
    let icon: String
    let value: String
    var suffix: String?
    var detail: String?
    var id: String { label }
}

struct StatGrid: View {
    let stats: [Stat]
    @ScaledMetric(relativeTo: .caption) private var minimumWidth: CGFloat = 158

    var body: some View {
        let column = GridItem(.adaptive(minimum: minimumWidth), spacing: 14)
        LazyVGrid(columns: [column], spacing: 14) {
            ForEach(stats) { stat in
                VStack(alignment: .leading, spacing: 6) {
                    Label(stat.label, systemImage: stat.icon)
                        .font(.caption.weight(.medium)).foregroundStyle(.faint)
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(stat.value).font(.title2.weight(.bold)).monospacedDigit()
                        if let suffix = stat.suffix { Text(suffix).font(.subheadline.weight(.semibold)) }
                    }
                    .foregroundStyle(.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    if let detail = stat.detail {
                        Text(detail).font(.caption).foregroundStyle(.faint)
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .card()
                .accessibilityElement(children: .combine)
            }
        }
    }
}

struct RangePicker: View {
    @Binding var range: ChartRange

    var body: some View {
        HStack(spacing: 2) {
            ForEach(ChartRange.allCases) { option in
                Button { withAnimation(.snappy(duration: 0.2)) { range = option } } label: {
                    Text(option.rawValue)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(option == range ? .white : .ink)
                        .frame(minWidth: 40, minHeight: 32)
                        .background(option == range ? .brand : .clear, in: RoundedRectangle(cornerRadius: 9))
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(option == range ? .isSelected : [])
                .accessibilityLabel(option.accessibleName)
            }
        }
        .padding(3)
        .background(.wash, in: RoundedRectangle(cornerRadius: 12))
        .frame(maxWidth: .infinity)
    }
}

private extension ChartRange {
    var accessibleName: String {
        switch self {
        case .week: "Week"
        case .month: "Month"
        case .sixMonths: "Six months"
        case .year: "Year"
        }
    }
}

/// A menu that looks like the web app's select.
struct SelectLabel: View {
    let text: String
    var fullWidth = false

    var body: some View {
        HStack(spacing: 8) {
            Text(text).multilineTextAlignment(.leading)
            if fullWidth { Spacer(minLength: 0) }
            Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(.faint)
        }
        .font(.subheadline)
        .foregroundStyle(.ink)
        .padding(.horizontal, 12)
        .frame(minHeight: 38)
        .background(.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(.line) }
    }
}

struct LabeledField: View {
    let label: String
    @Binding var text: String
    var keyboard: UIKeyboardType = .default
    var prompt = ""
    var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.subheadline.weight(.medium))
            TextField(label, text: $text, prompt: Text(prompt))
                .keyboardType(keyboard)
                .accessibilityLabel(label)
                .input(isInvalid: error != nil)
            if let error { ErrorText(error) }
        }
        .foregroundStyle(.ink)
    }
}

struct ErrorText: View {
    let message: String
    init(_ message: String) { self.message = message }

    var body: some View {
        Text(message).font(.subheadline).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true)
    }
}

struct Notice: View {
    let text: String
    var isError = false

    var body: some View {
        Label(text, systemImage: isError ? "exclamationmark.circle" : "info.circle")
            .font(.subheadline)
            .foregroundStyle(isError ? .danger : .ink)
            .card(12, border: isError ? .danger.opacity(0.3) : .line)
    }
}

/// A message with one way forward, for empty and failed screens.
struct Placeholder: View {
    let text: String
    var action: String?
    var perform: () -> Void = {}

    var body: some View {
        VStack(spacing: 12) {
            Text(text).caption().multilineTextAlignment(.center)
            if let action { Button(action, action: perform).buttonStyle(.fit(.outline)) }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
    }
}

/// Shows what a resource holds, and only falls back to a spinner or an error
/// when there is nothing to show.
struct ResourceView<Value: Sendable, Content: View>: View {
    let resource: Resource<Value>
    @ViewBuilder let content: (Value) -> Content

    var body: some View {
        if let value = resource.value {
            content(value)
        } else if let error = resource.error {
            Placeholder(text: error, action: "Try again") { Task { await resource.load(force: true) } }
        } else {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
        }
    }
}

// MARK: Sheets

/// A bottom sheet sized to its content, with the web dialogs' title and description.
struct FitSheet<Content: View>: View {
    let title: String
    var detail: String?
    @ViewBuilder let content: Content
    @Environment(\.dismiss) private var dismiss
    @State private var height: CGFloat = 320

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top) {
                    Text(title).font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button { dismiss() } label: {
                        Image(systemName: "xmark").font(.subheadline.weight(.semibold)).foregroundStyle(.faint)
                            .frame(width: 44, height: 44).contentShape(.rect)
                    }
                    .padding(-12)
                    .accessibilityLabel("Close")
                }
                if let detail { Text(detail).caption() }
                content
            }
            .foregroundStyle(.ink)
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                GeometryReader { proxy in
                    Color.clear
                        .onAppear { height = proxy.size.height }
                        .onChange(of: proxy.size.height) { height = $1 }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .presentationDetents([.height(height), .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Color(light: 0xFFFFFF, dark: 0x121212))
        .presentationCornerRadius(22)
    }
}

// MARK: Toasts

@MainActor @Observable
final class Toaster {
    struct Toast: Equatable {
        let id = UUID()
        let text: String
        let isError: Bool
    }

    private(set) var toast: Toast?

    func show(_ text: String, isError: Bool = false) {
        let next = Toast(text: text, isError: isError)
        withAnimation(.snappy) { toast = next }
        AccessibilityNotification.Announcement(text).post()
        Task {
            try? await Task.sleep(for: .seconds(isError ? 5 : 3))
            if toast == next { dismiss() }
        }
    }

    func dismiss() { withAnimation(.snappy) { toast = nil } }
}

struct ToastOverlay: View {
    @Environment(Toaster.self) private var toaster

    var body: some View {
        if let toast = toaster.toast {
            Button(action: toaster.dismiss) {
                Label(toast.text, systemImage: toast.isError ? "exclamationmark.circle.fill" : "checkmark.circle.fill")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(toast.isError ? .danger : .ink)
                    .multilineTextAlignment(.leading)
                    .padding(14)
                    .background(.popover, in: RoundedRectangle(cornerRadius: 14))
                    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(.line) }
                    .shadow(color: .black.opacity(0.2), radius: 12, y: 4)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .transition(.move(edge: .top).combined(with: .opacity))
            .id(toast.id)
        }
    }
}

// MARK: Set history

/// The set table used on workout and exercise history. Timed exercises trade
/// weight and volume for work and rest, as on the web.
struct SetTable: View {
    let sets: [LoggedSet]
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The number to show for each set, when it isn't simply its position.
    var numbers: [Int]?

    var body: some View {
        let isTimed = sets.contains { $0.timing != nil }
        if typeSize >= .xxLarge {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(sets.enumerated()), id: \.element.id) { index, set in
                    Divider().overlay(.line)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Set \(numbers?[index] ?? index + 1)").foregroundStyle(.faint)
                        Text(measurement(set)).fontWeight(.semibold)
                        warmup(set)
                        if let timing = set.timing {
                            Text("\(clockText(Double(timing.seconds))) work")
                            if let rest = timing.restSeconds { Text("Rest after: \(clockText(Double(rest)))") }
                        } else if !isTimed {
                            Text("\(weightText(set.volume)) vol")
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .font(.subheadline).monospacedDigit().foregroundStyle(.ink)
        } else {
            table(isTimed: isTimed)
        }
    }

    private func table(isTimed: Bool) -> some View {
        Grid(alignment: .trailing, horizontalSpacing: 14, verticalSpacing: 0) {
            GridRow {
                Text("Set").gridColumnAlignment(.leading)
                if isTimed {
                    Text("Details").gridColumnAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                    Text("Work")
                    Text("Rest after")
                } else {
                    Text("Weight").frame(maxWidth: .infinity, alignment: .trailing)
                    Text("Reps")
                    Text("Volume").frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .font(.caption).foregroundStyle(.faint).padding(.bottom, 7)
            ForEach(Array(sets.enumerated()), id: \.element.id) { index, set in
                Divider().overlay(.line)
                GridRow(alignment: .firstTextBaseline) {
                    Text("\(numbers?[index] ?? index + 1)").foregroundStyle(.faint)
                    if isTimed { timed(set) } else { lifted(set) }
                }
                .padding(.vertical, 9)
                .accessibilityElement(children: .combine)
            }
        }
        .font(.subheadline)
        .monospacedDigit()
        .foregroundStyle(.ink)
    }

    @ViewBuilder private func lifted(_ set: LoggedSet) -> some View {
        VStack(alignment: .trailing, spacing: 1) {
            Text(set.weight.map { "\(weightText($0)) lb" } ?? "—").fontWeight(.semibold)
            warmup(set)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        Text("\(set.reps)").fontWeight(.semibold)
        Text("\(weightText(set.volume)) vol").foregroundStyle(.faint)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private func measurement(_ set: LoggedSet) -> String {
        if let timing = set.timing, timing.kind != .lift { return timing.measurement }
        return (set.weight.map { "\(weightText($0)) lb × " } ?? "") + "\(set.reps) reps"
    }

    @ViewBuilder private func timed(_ set: LoggedSet) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(measurement(set)).fontWeight(.semibold)
            warmup(set)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        Text(set.timing.map { clockText(Double($0.seconds)) } ?? "—").foregroundStyle(.faint)
        VStack(alignment: .trailing, spacing: 1) {
            Text(set.timing?.restSeconds.map { clockText(Double($0)) } ?? "—").fontWeight(.semibold)
            if set.timing?.restSeconds != nil {
                Text("before next set").font(.caption2).foregroundStyle(.faint)
            }
        }
    }

    @ViewBuilder private func warmup(_ set: LoggedSet) -> some View {
        if set.setType == .warmup { Text("Warmup").font(.caption2).foregroundStyle(.faint) }
    }
}

/// Wraps its children onto as many rows as they need.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let frames = arrange(subviews, width: proposal.width ?? .infinity)
        return CGSize(
            width: proposal.width ?? frames.map(\.maxX).max() ?? 0, height: frames.map(\.maxY).max() ?? 0
        )
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, frame) in zip(subviews, arrange(subviews, width: bounds.width)) {
            view.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(frame.size)
            )
        }
    }

    private func arrange(_ subviews: Subviews, width: CGFloat) -> [CGRect] {
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        return subviews.map { view in
            var size = view.sizeThatFits(.unspecified)
            size.width = min(size.width, width)
            if x > 0, x + size.width > width {
                x = 0
                y += row + spacing
                row = 0
            }
            defer {
                x += size.width + spacing
                row = max(row, size.height)
            }
            return CGRect(origin: CGPoint(x: x, y: y), size: size)
        }
    }
}
