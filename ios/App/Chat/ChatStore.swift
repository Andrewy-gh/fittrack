import Foundation
import Observation

/// Conversations with the AI coach. A reply keeps being written on the server
/// when the app loses its connection, so this always ends by reading it back.
@MainActor @Observable
final class ChatStore {
    enum Access { case checking, ready, blocked, unavailable }

    let api: APIClient
    let conversations: Resource<[ChatConversation]>
    let billing: Resource<BillingStatus>
    private let grants: Resource<[FeatureAccess]>

    private(set) var currentID: Int?
    private(set) var conversation: ChatConversation?
    private(set) var messages: [ChatMessage] = []
    private(set) var isLoading = false
    private(set) var isResponding = false
    private(set) var isConfirmingPayment = false
    private(set) var error: String?
    /// Unsent text. Kept per conversation while the app is open.
    var prompt: String {
        get { prompts[currentID ?? 0] ?? "" }
        set { prompts[currentID ?? 0] = newValue }
    }

    private var prompts: [Int: String] = [:]
    private var runID: Int?
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private var sequence = 0

    init(api: APIClient) {
        self.api = api
        conversations = Resource(or: "Could not load recent chats.") { try await api.get("ai/conversations") }
        billing = Resource(or: "Could not confirm billing.") { try await api.get("billing/status") }
        grants = Resource(or: "Could not confirm access.") { try await api.get("features/access") }
    }

    // MARK: Access

    var access: Access {
        if let grants = grants.value { return grants.contains { $0.key == FeatureAccess.chat } ? .ready : .blocked }
        return grants.error == nil ? .checking : .unavailable
    }

    func loadAccess(force: Bool = false) async {
        async let first: Void = grants.load(force: force)
        async let second: Void = billing.load(force: force)
        _ = await (first, second)
    }

    /// Stripe tells the server about a payment a moment after its page closes.
    func confirmPayment() async {
        isConfirmingPayment = true
        defer { isConfirmingPayment = false }
        for delay in [0, 1, 2, 4, 8] {
            try? await Task.sleep(for: .seconds(delay))
            await loadAccess(force: true)
            if access == .ready { return }
        }
    }

    // MARK: Conversations

    func startNew() {
        leave()
        currentID = nil
    }

    func open(_ id: Int) {
        guard id != currentID else { return }
        leave()
        currentID = id
        work = Task { await load(id) }
    }

    private func leave() {
        work?.cancel()
        work = nil
        conversation = nil
        messages = []
        error = nil
        isLoading = false
        isResponding = false
        runID = nil
    }

    /// Reads the conversation again, picking up a reply that finished elsewhere.
    func refresh() async {
        guard let id = currentID, !isResponding else { return }
        work?.cancel()
        let task = Task { await load(id) }
        work = task
        await task.value
    }

    private func load(_ id: Int) async {
        isLoading = messages.isEmpty
        defer { if currentID == id { isLoading = false } }
        do {
            let detail = try await fetch(id)
            if !detail.isSettled { await follow(id) }
        } catch {
            guard currentID == id, !error.isCancellation else { return }
            self.error = error.message(or: "Could not load this chat.")
        }
    }

    @discardableResult
    private func fetch(_ id: Int) async throws -> ChatDetail {
        let detail: ChatDetail = try await api.get("ai/conversations/\(id)")
        try Task.checkCancellation()
        guard currentID == id else { throw CancellationError() }
        conversation = detail.conversation
        messages = detail.messages
        runID = detail.activeRun?.id
        sequence = detail.activeRun?.latestSequence ?? 0
        error = nil
        return detail
    }

    func delete(_ id: Int) async -> String? {
        do {
            try await api.perform(.delete, "ai/conversations/\(id)")
        } catch let failure as APIError where failure.status == 404 {
            // Already gone.
        } catch let failure as APIError where failure.status == 409 {
            return "Stop the response before deleting this chat, then try again."
        } catch {
            return error.message(or: "Could not delete this chat.")
        }
        prompts[id] = nil
        if currentID == id { startNew() }
        await conversations.load(force: true)
        return nil
    }

    func deleteAll() async throws {
        try await api.perform(.delete, "ai/conversations")
        prompts = [:]
        startNew()
        conversations.set([])
    }

    // MARK: Sending

    func send(_ text: String? = nil) {
        let text = (text ?? prompt).trimmed
        guard !text.isEmpty, !isResponding, access == .ready else { return }
        work?.cancel()
        isResponding = true
        error = nil
        work = Task {
            await deliver(text)
            guard !Task.isCancelled else { return }
            isResponding = false
            await conversations.load(force: true)
            await loadAccess(force: true)
        }
    }

    private func deliver(_ text: String) async {
        let before = messages
        var id = currentID
        do {
            if id == nil {
                let created: ChatConversation = try await api.send(.post, "ai/conversations")
                try Task.checkCancellation()
                prompts[created.id] = prompts[0]
                prompts[0] = nil
                currentID = created.id
                conversation = created
                id = created.id
            }
            guard let id else { return }
            // Negative ids stand in until the server names the messages.
            messages.append(ChatMessage(id: -1, role: .user, content: text, status: .completed))
            messages.append(ChatMessage(id: -2, role: .assistant, content: "", status: .streaming))
            struct Body: Encodable { let prompt, timezone: String }
            let bytes = try await api.stream(
                .post, "ai/conversations/\(id)/messages/stream", body: Body(prompt: text, timezone: TimeZone.current.identifier)
            )
            prompts[id] = nil
            sequence = 0
            do { try await read(bytes) } catch { if error.isCancellation { throw error } }
            await follow(id)
        } catch {
            guard !error.isCancellation, currentID == id else { return }
            if error is APIError {
                // Refused before anything was sent to the coach. The text stays to try again.
                messages = before
                prompt = text
                self.error = error.message(or: "Could not send your message.")
            } else if let id {
                // The request may have arrived even though its answer didn't.
                await follow(id)
                if messages.last(where: { $0.role == .user })?.content != text { prompt = text }
            } else {
                messages = before
                self.error = error.message(or: "Could not start a chat. Try again.")
            }
        }
    }

    private func read(_ bytes: URLSession.AsyncBytes) async throws {
        var parser = EventStreamParser()
        var buffered = ""
        var shownAt = ContinuousClock.now
        func show() {
            guard !buffered.isEmpty, let last = messages.indices.last, messages[last].role == .assistant else { return }
            messages[last].content += buffered
            buffered = ""
            shownAt = .now
        }
        // `lines` drops the blank lines that end each event, so split by hand.
        var line: [UInt8] = []
        for try await byte in bytes {
            guard byte == UInt8(ascii: "\n") else {
                line.append(byte)
                continue
            }
            let event = try parser.consume(String(decoding: line, as: UTF8.self))
            line.removeAll(keepingCapacity: true)
            guard let event else { continue }
            if let next = event.sequence { sequence = next }
            switch event.type {
            case .start:
                runID = event.runID ?? runID
            case .delta:
                buffered += event.delta ?? ""
                // Fast enough to look live without laying out text for every token.
                if shownAt.duration(to: .now) > .milliseconds(60) { show() }
            case .done:
                show()
                if let last = messages.indices.last, messages[last].role == .assistant {
                    if let text = event.text { messages[last].content = text }
                    messages[last].status = event.status ?? .completed
                }
                return
            case .error:
                show()
                return
            }
        }
        show()
    }

    /// Reads the saved conversation until the reply is finished, streaming the
    /// rest of it when the server still can.
    private func follow(_ id: Int) async {
        isResponding = true
        defer { if currentID == id { isResponding = false } }
        let deadline = ContinuousClock.now + .seconds(180)
        var failures = 0
        while ContinuousClock.now < deadline, !Task.isCancelled, currentID == id {
            do {
                let detail = try await fetch(id)
                if detail.isSettled { return }
                failures = 0
                if let run = detail.activeRun {
                    let bytes = try await api.stream(
                        .get, "ai/conversations/\(id)/messages/stream/resume",
                        query: ["runId": "\(run.id)", "afterSequence": "\(run.latestSequence ?? 0)"]
                    )
                    try await read(bytes)
                } else {
                    try await api.perform(.post, "ai/conversations/\(id)/messages/recover")
                }
            } catch {
                if error.isCancellation { return }
                failures += 1
                if failures >= 5 { break }
            }
            try? await Task.sleep(for: .seconds(1))
        }
        guard currentID == id, !Task.isCancelled else { return }
        error = "Couldn’t finish loading the reply. Pull down to check again."
        if let last = messages.indices.last, messages[last].status == .streaming { messages[last].status = .failed }
    }

    var canStop: Bool { isResponding && runID != nil }

    func stop() async {
        guard let id = currentID, let runID else { return }
        do {
            try await api.perform(.post, "ai/conversations/\(id)/runs/\(runID)/stop")
        } catch {
            guard currentID == id else { return }
            self.error = error.message(or: "Could not stop the response.")
        }
    }

    // MARK: Workout drafts

    func log(_ workout: WorkoutRequest, conversation id: Int, run: Int?) async throws {
        struct Body: Encodable { let sourceRunId: Int?; let workout: WorkoutRequest }
        try await api.perform(
            .post, "ai/conversations/\(id)/latest-workout-draft/log", body: Body(sourceRunId: run, workout: workout)
        )
        if currentID == id { _ = try? await fetch(id) }
    }

    func billingURL(_ path: String, query: [String: String] = [:]) async throws -> URL {
        struct Session: Decodable { let url: URL }
        let session: Session = try await api.send(.post, "billing/\(path)", query: query)
        return session.url
    }
}
