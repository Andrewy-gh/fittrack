import Foundation

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var nonEmpty: String? { isEmpty ? nil : self }
}

/// 1:05, and 75:00 rather than 1:15:00, as on the web.
func clockText(_ seconds: Double) -> String {
    let seconds = Int(max(0, min(seconds, 1e9)))
    return "\(seconds / 60):" + String(format: "%02d", seconds % 60)
}

/// Whole numbers without a decimal point, otherwise one place. Grouped by thousands.
func weightText(_ value: Double?) -> String {
    guard let value, value.isFinite else { return "0" }
    let rounded = (value * 10).rounded() / 10
    let text = rounded == rounded.rounded() ? String(format: "%.0f", rounded) : String(format: "%.1f", rounded)
    let parts = text.split(separator: ".")
    var whole = ""
    for (offset, digit) in parts[0].reversed().enumerated() {
        if offset > 0, offset % 3 == 0, digit != "-" { whole.append(",") }
        whole.append(digit)
    }
    let grouped = String(whole.reversed())
    return parts.count > 1 ? "\(grouped).\(parts[1])" : grouped
}

func count(_ number: Int, _ noun: String) -> String { "\(number) \(noun)\(number == 1 ? "" : "s")" }

// MARK: Dates

private func formatter(_ format: String, zone: TimeZone? = nil) -> DateFormatter {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.timeZone = zone ?? .autoupdatingCurrent
    formatter.dateFormat = format
    return formatter
}

private let timestamps = formatter("yyyy-MM-dd'T'HH:mm:ss'Z'", zone: TimeZone(identifier: "UTC"))
private let wholeTimestamps = formatter("yyyy-MM-dd'T'HH:mm:ssXXXXX")
private let dayKeys = formatter("yyyy-MM-dd")
private let dayNames = formatter("EEE MM/dd/yyyy")
private let times = formatter("h:mm a")

/// The one timestamp layout the workout API accepts.
func apiTimestamp(_ date: Date) -> String { timestamps.string(from: date) }

/// Reads RFC 3339 with any number of fractional digits.
func parseTimestamp(_ text: String) -> Date? {
    guard let dot = text.firstIndex(of: ".") else { return wholeTimestamps.date(from: text) }
    let digits = text[text.index(after: dot)...].prefix { $0.isNumber }
    guard let whole = wholeTimestamps.date(from: String(text[..<dot]) + text[digits.endIndex...]) else { return nil }
    return whole.addingTimeInterval(Double("0." + digits) ?? 0)
}

/// yyyy-MM-dd in the viewer's time zone.
func dayKey(_ date: Date) -> String { dayKeys.string(from: date) }

/// Local midnight for a yyyy-MM-dd day, ignoring any time that follows it.
func parseDay(_ text: String) -> Date? {
    let day = String(text.prefix(10))
    guard let date = dayKeys.date(from: day), dayKey(date) == day else { return nil }
    return date
}

/// A calendar date is a day, never an instant to convert between time zones.
func workoutDay(_ date: Date, _ intent: DateIntent?) -> Date {
    if intent?.kind == .calendar, let day = intent?.date.flatMap(parseDay) { return day }
    return date
}

func workoutDayText(_ date: Date, _ intent: DateIntent?) -> String {
    dayNames.string(from: workoutDay(date, intent))
}

/// Nil when the workout was logged against a day without a time.
func workoutTimeText(_ date: Date, _ intent: DateIntent?) -> String? {
    intent?.kind == .calendar ? nil : times.string(from: date)
}

/// Weeks start on Monday everywhere in FitTrack.
var trainingCalendar: Calendar {
    var calendar = Calendar(identifier: .iso8601)
    calendar.timeZone = .autoupdatingCurrent
    return calendar
}
