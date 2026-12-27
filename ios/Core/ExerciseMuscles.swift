import Foundation

struct ExerciseMuscles: Codable, Equatable, Sendable {
    enum Role: String, CaseIterable, Sendable { case primary, secondary }

    static let regions = [
        ("Chest and shoulders", ["chest", "shoulders"]),
        ("Back", ["traps", "lats", "middle back", "lower back"]),
        ("Arms", ["biceps", "triceps", "forearms"]),
        ("Core", ["abdominals"]),
        ("Legs", ["glutes", "quadriceps", "hamstrings", "calves", "adductors", "abductors"])
    ]
    static let labels = regions.flatMap { $0.1 }

    private(set) var primary: [String]
    private(set) var secondary: [String]

    init(primary: [String] = [], secondary: [String] = []) {
        self.primary = Self.labels.filter(primary.contains)
        self.secondary = Self.labels.filter { secondary.contains($0) && !primary.contains($0) }
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        try self.init(primary: values.decode([String].self, forKey: .primary),
                      secondary: values.decode([String].self, forKey: .secondary))
    }

    var canSave: Bool { !primary.isEmpty }

    func role(of muscle: String) -> Role? {
        if primary.contains(muscle) { return .primary }
        return secondary.contains(muscle) ? .secondary : nil
    }

    mutating func toggle(_ muscle: String, as role: Role) {
        let removing = self.role(of: muscle) == role
        primary.removeAll { $0 == muscle }
        secondary.removeAll { $0 == muscle }
        guard !removing else { return }
        if role == .primary { primary.append(muscle) } else { secondary.append(muscle) }
        self = Self(primary: primary, secondary: secondary)
    }

    func payload(for catalog: CatalogEntry?) -> Self {
        self == catalog?.muscles ? Self() : self
    }
}

extension CatalogEntry {
    var muscles: ExerciseMuscles {
        ExerciseMuscles(primary: primaryMuscles, secondary: secondaryMuscles)
    }
}
