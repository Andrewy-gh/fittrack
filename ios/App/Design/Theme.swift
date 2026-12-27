import SwiftUI

/// The web app's palette, converted from its OKLCH tokens.
extension ShapeStyle where Self == Color {
    static var page: Color { Color(light: 0xF9F9F9, dark: 0x070707) }
    static var card: Color { Color(light: 0xFFFFFF, dark: 0x121212) }
    static var popover: Color { Color(light: 0xFFFFFF, dark: 0x1C1C1E) }
    static var ink: Color { Color(light: 0x1D1D1F, dark: 0xF5F5F7) }
    /// Muted text.
    static var faint: Color { Color(light: 0x636366, dark: 0x8E8E93) }
    /// Muted fills, such as secondary buttons and badges.
    static var wash: Color { Color(light: 0xF2F2F7, dark: 0x1C1C1E) }
    static var line: Color { Color(light: 0xE5E5EA, dark: 0x262626) }
    static var brand: Color { Color(light: 0xCF0046, dark: 0xCF0046) }
    /// A brighter brand red that stays readable as text on dark pages.
    static var brandText: Color { Color(light: 0xCF0046, dark: 0xFF2D55) }
    static var danger: Color { Color(light: 0xC10007, dark: 0xFF453A) }
    static var rest: Color { Color(light: 0x007A55, dark: 0x00D492) }
    static var restFill: Color { Color(light: 0x00BC7D, dark: 0x00BC7D) }
}

extension Color {
    init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1
        )
    }
}

enum Appearance: String, CaseIterable, Identifiable {
    case system, light, dark
    static let key = "appearance"

    var id: Self { self }
    var label: String { rawValue.capitalized }
    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

// MARK: Buttons

struct FitButtonStyle: ButtonStyle {
    enum Kind { case primary, secondary, outline, ghost, destructive, destructiveOutline }

    let kind: Kind
    var large = false
    var fullWidth = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        configuration.label
            .font((large ? Font.body : .subheadline).weight(.medium))
            .lineLimit(nil)
            .foregroundStyle(foreground)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: large ? 48 : 38)
            .padding(.horizontal, large ? 22 : 14)
            .background(fill, in: shape)
            .overlay { if hasBorder { shape.strokeBorder(.line) } }
            .contentShape(shape)
            .opacity(isEnabled ? (configuration.isPressed ? 0.7 : 1) : 0.45)
    }

    private var hasBorder: Bool { kind == .outline || kind == .destructiveOutline }

    private var foreground: Color {
        switch kind {
        case .primary, .destructive: .white
        case .destructiveOutline: .danger
        default: .ink
        }
    }

    private var fill: Color {
        switch kind {
        case .primary: .brand
        case .destructive: Color(light: 0xC10007, dark: 0xB3201A)
        case .secondary: .wash
        case .outline, .destructiveOutline: .card
        case .ghost: .clear
        }
    }
}

extension ButtonStyle where Self == FitButtonStyle {
    static func fit(_ kind: FitButtonStyle.Kind, large: Bool = false, fullWidth: Bool = false) -> Self {
        FitButtonStyle(kind: kind, large: large, fullWidth: fullWidth)
    }
}

/// Dims a tappable card or row while it is pressed.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(.rect).opacity(configuration.isPressed ? 0.6 : 1)
    }
}

extension ButtonStyle where Self == RowButtonStyle {
    static var row: Self { RowButtonStyle() }
}

struct CheckboxStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .font(.body)
                    .foregroundStyle(configuration.isOn ? .brand : .faint)
                configuration.label.multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation { Toggle(isOn: configuration.$isOn) { configuration.label } }
    }
}

extension ToggleStyle where Self == CheckboxStyle {
    static var checkbox: Self { CheckboxStyle() }
}

// MARK: Surfaces

extension View {
    func card(_ padding: CGFloat = 16, radius: CGFloat = 14, border: Color = .line) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return self.padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.card, in: shape)
            .overlay { shape.strokeBorder(border) }
    }

    func input(isInvalid: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(Color(light: 0xFFFFFF, dark: 0x0F0F0F), in: shape)
            .overlay { shape.strokeBorder(isInvalid ? .danger : .line) }
    }

    /// Short explanatory text.
    func caption() -> some View { font(.subheadline).foregroundStyle(.faint).fixedSize(horizontal: false, vertical: true) }

    func eyebrow() -> some View { font(.caption.weight(.medium)).textCase(.uppercase).kerning(0.4).foregroundStyle(.faint) }
}
