import Foundation

struct APIError: LocalizedError, Equatable {
    let status: Int
    let message: String
    var errorDescription: String? { message }

    static let sessionExpired = APIError(status: 401, message: "Your session has expired. Sign in again.")
}

extension Error {
    var isCancellation: Bool { self is CancellationError || (self as? URLError)?.code == .cancelled }

    var isOffline: Bool {
        [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .timedOut]
            .contains((self as? URLError)?.code)
    }

    /// A message fit to show, never a raw decoding or transport dump.
    func message(or fallback: String) -> String {
        if isOffline { return "You’re offline. Check your connection and try again." }
        if let error = self as? APIError { return error.message }
        if let error = self as? StackAuth.Failure { return error.message }
        return fallback
    }
}

/// The FitTrack server and sign-in project, set in Info.plist.
enum AppConfiguration {
    static let api = URL(string: string("FitTrackAPIBaseURL")) ?? URL(string: "https://fittrack.fly.dev/api")!
    static let web = api.deletingLastPathComponent()
    static let stackProject = string("StackProjectID")
    static let stackKey = string("StackPublishableClientKey")

    private static func string(_ key: String) -> String {
        Bundle.main.object(forInfoDictionaryKey: key) as? String ?? ""
    }
}

/// Requests to the FitTrack API as the signed-in user.
final class APIClient: Sendable {
    enum Method: String { case get = "GET", post = "POST", put = "PUT", patch = "PATCH", delete = "DELETE" }

    private let auth: StackAuth
    private let userID: String
    private let session: URLSession
    private let onExpiry: @Sendable () async -> Void

    init(auth: StackAuth, userID: String, onExpiry: @escaping @Sendable () async -> Void) {
        self.auth = auth
        self.userID = userID
        self.onExpiry = onExpiry
        let configuration = URLSessionConfiguration.default
        // The app keeps its own copy of what it shows. Training data stays out of the shared disk cache.
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        session = URLSession(configuration: configuration)
    }

    func get<T: Decodable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try decode(await data(.get, path, query: query, body: nil))
    }

    func send<T: Decodable>(
        _ method: Method, _ path: String, query: [String: String] = [:], body: (some Encodable)? = String?.none
    ) async throws -> T {
        try decode(await data(method, path, query: query, body: body.map(JSONEncoder().encode)))
    }

    func perform(
        _ method: Method, _ path: String, query: [String: String] = [:], body: (some Encodable)? = String?.none,
        idempotencyKey: UUID? = nil
    ) async throws {
        _ = try await data(method, path, query: query, body: body.map(JSONEncoder().encode), idempotencyKey: idempotencyKey)
    }

    /// Lines of a streamed response. Lines arrive as the server flushes them.
    func stream(
        _ method: Method, _ path: String, query: [String: String] = [:], body: (some Encodable)? = String?.none
    ) async throws -> URLSession.AsyncBytes {
        let body = try body.map(JSONEncoder().encode)
        for attempt in 0..<2 {
            var request = try await request(method, path, query: query, body: body, refreshing: attempt > 0)
            request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
            request.timeoutInterval = 180
            let (bytes, response) = try await session.bytes(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return bytes }
            if status == 401, attempt == 0 { continue }
            var data = Data()
            for try await byte in bytes.prefix(16_384) { data.append(byte) }
            try await fail(status: status, data: data)
        }
        throw APIError.sessionExpired
    }

    private func data(
        _ method: Method, _ path: String, query: [String: String], body: Data?, idempotencyKey: UUID? = nil
    ) async throws -> Data {
        for attempt in 0..<2 {
            var request = try await request(method, path, query: query, body: body, refreshing: attempt > 0)
            request.setValue(idempotencyKey?.uuidString.lowercased(), forHTTPHeaderField: "Idempotency-Key")
            let (data, response) = try await session.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { return data }
            // A rejected token was never acted on, so one retry with a new one is safe.
            if status == 401, attempt == 0 { continue }
            try await fail(status: status, data: data)
        }
        throw APIError.sessionExpired
    }

    private func request(
        _ method: Method, _ path: String, query: [String: String], body: Data?, refreshing: Bool
    ) async throws -> URLRequest {
        var url = AppConfiguration.api.appending(path: path)
        if !query.isEmpty {
            url.append(queryItems: query.sorted { $0.key < $1.key }.map(URLQueryItem.init))
        }
        var request = URLRequest(url: url)
        request.httpMethod = method.rawValue
        guard let token = try await auth.accessToken(refreshing: refreshing) else {
            await onExpiry()
            throw APIError.sessionExpired
        }
        request.setValue(token, forHTTPHeaderField: "x-stack-access-token")
        // The server refuses the request if the token belongs to someone else.
        request.setValue(userID, forHTTPHeaderField: "x-fittrack-expected-user")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func fail(status: Int, data: Data) async throws -> Never {
        if status == 401 {
            await onExpiry()
            throw APIError.sessionExpired
        }
        struct Body: Decodable { let message: String? }
        let message = (try? JSONDecoder().decode(Body.self, from: data))?.message
        throw APIError(status: status, message: message?.nonEmpty ?? "FitTrack couldn’t complete that request.")
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        try JSONDecoder.api.decode(T.self, from: data)
    }
}
