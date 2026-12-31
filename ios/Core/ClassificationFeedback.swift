/// A write belongs to the exercise, even when SwiftUI replaces its card.
struct ClassificationFeedback {
    enum State { case saving, failed, cleared }
    private var writes: [Int: State] = [:]

    subscript(id: Int) -> State? { writes[id] }

    mutating func begin(_ id: Int) -> Bool {
        guard writes[id] != .saving else { return false }
        writes[id] = .saving
        return true
    }

    mutating func succeeded(_ id: Int, catalogID: String) {
        writes[id] = catalogID.isEmpty ? .cleared : nil
    }

    mutating func failed(_ id: Int) {
        writes[id] = .failed
    }

    /// A newer classification supersedes an unannounced clear.
    mutating func consumeClear(_ id: Int, isUnclassified: Bool) -> Bool {
        guard writes[id] == .cleared else { return false }
        writes[id] = nil
        return isUnclassified
    }
}
