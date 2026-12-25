import Foundation

struct ChatMessage: Decodable, Equatable, Identifiable, Sendable {
    enum Role: String, Decodable, Sendable { case user, assistant }
    enum Status: String, Decodable, Sendable { case streaming, completed, failed, stopped }

    var id: Int
    let role: Role
    var content: String
    var status: Status
    var errorMessage: String?

    enum CodingKeys: String, CodingKey {
        case id, role, content, status
        case errorMessage = "error_message"
    }

    init(id: Int, role: Role, content: String, status: Status) {
        self.id = id
        self.role = role
        self.content = content
        self.status = status
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(Int.self, forKey: .id)
        role = try values.decode(Role.self, forKey: .role)
        content = try values.decodeIfPresent(String.self, forKey: .content) ?? ""
        status = try values.decode(Status.self, forKey: .status)
        errorMessage = try values.decodeIfPresent(String.self, forKey: .errorMessage)
    }
}

/// A workout generated in chat. The date is a calendar day at midnight UTC.
struct ChatWorkoutDraft: Decodable, Equatable, Sendable {
    struct Exercise: Decodable, Equatable, Sendable {
        let name: String
        var catalog_id: String?
        let sets: [WorkoutSet]
    }

    let date: String
    var notes: String?
    var workoutFocus: String?
    var durationSeconds: Int?
    let exercises: [Exercise]

    func workout(conversation: Int, run: Int?, on now: Date) -> WorkoutDraft {
        var draft = WorkoutDraft(date: parseTimestamp(date) ?? now, source: .chat(conversation: conversation, run: run))
        // Chat proposes a day. Keep it as one, so no time zone can move it.
        draft.dateIntent = DateIntent(kind: .calendar, date: String(date.prefix(10)))
        draft.notes = notes ?? ""
        draft.focus = workoutFocus ?? ""
        draft.exercises = exercises.map { WorkoutExercise(name: $0.name, catalogID: $0.catalog_id, sets: $0.sets) }
        return draft
    }
}

struct ChatConversation: Decodable, Equatable, Identifiable, Sendable {
    struct DraftStatus: Decodable, Equatable, Sendable {
        var isSaved: Bool?
        var savedWorkoutID: Int?
        var sourceRunID: Int?

        enum CodingKeys: String, CodingKey {
            case isSaved = "is_saved"
            case savedWorkoutID = "saved_workout_id"
            case sourceRunID = "source_run_id"
        }
    }

    let id: Int
    var title: String?
    var createdAt: Date?
    var updatedAt: Date?
    var lastMessageAt: Date?
    var workoutDraft: ChatWorkoutDraft?
    var draftStatus: DraftStatus?

    var displayTitle: String { title?.trimmed.nonEmpty ?? "Chat #\(id)" }
    var lastActivity: Date? { lastMessageAt ?? updatedAt ?? createdAt }

    enum CodingKeys: String, CodingKey {
        case id, title
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case lastMessageAt = "last_message_at"
        case workoutDraft = "latest_workout_draft"
        case draftStatus = "latest_workout_draft_status"
    }
}

struct ChatDetail: Decodable, Equatable, Sendable {
    struct Run: Decodable, Equatable, Sendable {
        let id: Int
        var assistantMessageID: Int?
        var latestSequence: Int?

        enum CodingKeys: String, CodingKey {
            case id
            case assistantMessageID = "assistant_message_id"
            case latestSequence = "latest_sequence"
        }
    }

    var conversation: ChatConversation
    var messages: [ChatMessage]
    var activeRun: Run?

    enum CodingKeys: String, CodingKey {
        case conversation, messages
        case activeRun = "active_run"
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        conversation = try values.decode(ChatConversation.self, forKey: .conversation)
        messages = try values.decodeIfPresent([ChatMessage].self, forKey: .messages) ?? []
        activeRun = try values.decodeIfPresent(Run.self, forKey: .activeRun)
    }

    var isSettled: Bool { activeRun == nil && !messages.contains { $0.status == .streaming } }
}

struct ChatStreamEvent: Decodable, Equatable, Sendable {
    enum Kind: String, Decodable, Sendable { case start, delta, done, error }

    let type: Kind
    var runID: Int?
    var messageID: Int?
    var sequence: Int?
    var delta: String?
    var text: String?
    var status: ChatMessage.Status?
    var message: String?
    var workoutDraft: ChatWorkoutDraft?

    enum CodingKeys: String, CodingKey {
        case type, sequence, delta, text, status, message
        case runID = "run_id"
        case messageID = "message_id"
        case workoutDraft = "workout_draft"
    }
}

/// Reads server-sent events one line at a time.
struct EventStreamParser {
    private var data: [String] = []

    /// Returns an event when `line` completes one.
    mutating func consume(_ line: String) throws -> ChatStreamEvent? {
        let line = line.hasSuffix("\r") ? String(line.dropLast()) : line
        if line.isEmpty { return try finish() }
        if line.hasPrefix("data:") {
            let value = line.dropFirst(5)
            data.append(String(value.first == " " ? value.dropFirst() : value))
        }
        return nil
    }

    mutating func finish() throws -> ChatStreamEvent? {
        guard !data.isEmpty else { return nil }
        defer { data = [] }
        return try JSONDecoder.api.decode(ChatStreamEvent.self, from: Data(data.joined(separator: "\n").utf8))
    }
}
