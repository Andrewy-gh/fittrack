import AuthenticationServices
import CryptoKit
import Foundation

/// Sign-in against the same Stack Auth project as the web app, over its REST API.
actor StackAuth {
    struct Failure: LocalizedError, Equatable {
        let code: String
        let message: String
        /// Continues a sign-in that needs an authenticator code.
        var attempt: String?
        var errorDescription: String? { message }
    }

    struct User: Codable, Equatable, Sendable {
        let id: String
        var email: String?
        var name: String?

        enum CodingKeys: String, CodingKey {
            case id
            case email = "primary_email"
            case name = "display_name"
        }

        var label: String { name?.nonEmpty ?? email ?? "Your account" }
    }

    /// What the project allows. Read at launch, so a method turned on for the web
    /// app appears here without a new build.
    struct Methods: Equatable, Sendable {
        var password = true
        var code = true
        var signUp = true
        var providers: [String] = []
    }

    enum Outcome: Equatable, Sendable {
        case signedIn(User)
        /// The account needs a code from an authenticator app to continue.
        case needsAuthenticator(attempt: String)
    }

    private struct Session: Codable {
        var access: String
        var refresh: String?
        var user: User?
    }

    private static let base = URL(string: "https://api.stack-auth.com/api/v1")!
    private static let callbackScheme = "hexclave-mobile-oauth-url"
    private let project = AppConfiguration.stackProject
    private let key = AppConfiguration.stackKey
    private let item = KeychainItem(account: "session")
    private var session: Session?
    private var refreshing: Task<String?, Error>?

    init() {
        session = item.read().flatMap { try? JSONDecoder().decode(Session.self, from: $0) }
        // Keychain items outlive the app. A fresh install should start signed out.
        if !UserDefaults.standard.bool(forKey: "hasLaunched") {
            UserDefaults.standard.set(true, forKey: "hasLaunched")
            item.write(nil)
            session = nil
        }
    }

    var user: User? { session?.user }

    // MARK: Tokens

    /// A token with some life left, or nil once the session has ended. A failed
    /// connection throws instead, so being offline never signs anyone out.
    func accessToken(refreshing force: Bool = false) async throws -> String? {
        guard let session else { return nil }
        if !force, Self.expiry(of: session.access) > .now.addingTimeInterval(30) { return session.access }
        if let refreshing { return try await refreshing.value }
        let task = Task { try await refresh() }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    private func refresh() async throws -> String? {
        guard let token = session?.refresh else { return nil }
        do {
            let body: Tokens = try await exchange(["grant_type": "refresh_token", "refresh_token": token])
            // Signing out while the request was in flight wins.
            guard session?.refresh == token else { return nil }
            session?.access = body.access_token
            if let next = body.refresh_token { session?.refresh = next }
            persist()
            return body.access_token
        } catch let error as Failure where !error.code.hasPrefix("http_") {
            // Only a named refusal ends the session, not a captive portal's error page.
            if session?.refresh == token { store(nil) }
            return nil
        }
    }

    private static func expiry(of token: String) -> Date {
        struct Claims: Decodable { let exp: Double }
        let parts = token.split(separator: ".")
        guard parts.count == 3 else { return .distantPast }
        var payload = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
        guard let data = Data(base64Encoded: payload),
              let claims = try? JSONDecoder().decode(Claims.self, from: data) else { return .distantPast }
        return Date(timeIntervalSince1970: claims.exp)
    }

    private func store(_ next: Session?) {
        session = next
        persist()
    }

    private func persist() { item.write(session.flatMap { try? JSONEncoder().encode($0) }) }

    // MARK: Signing in

    func methods() async throws -> Methods {
        struct Project: Decodable {
            struct Config: Decodable {
                struct Provider: Decodable { let id: String }
                var credential_enabled: Bool?
                var magic_link_enabled: Bool?
                var sign_up_enabled: Bool?
                var enabled_oauth_providers: [Provider]?
            }
            let config: Config
        }
        let config = try await call(Project.self, "GET", "projects/current").config
        return Methods(
            password: config.credential_enabled ?? false, code: config.magic_link_enabled ?? false,
            signUp: config.sign_up_enabled ?? true,
            providers: (config.enabled_oauth_providers ?? []).map(\.id)
        )
    }

    func signIn(email: String, password: String) async throws -> Outcome {
        try await enter { try await self.call(Tokens.self, "POST", "auth/password/sign-in", ["email": email, "password": password]) }
    }

    func signUp(email: String, password: String) async throws -> Outcome {
        try await enter {
            try await self.call(Tokens.self, "POST", "auth/password/sign-up", [
                "email": email, "password": password, "verification_callback_url": Self.handler("email-verification")
            ])
        }
    }

    /// Emails a six-digit code. The returned nonce ties the code to this device.
    func sendCode(to email: String) async throws -> String {
        struct Sent: Decodable { let nonce: String }
        return try await call(Sent.self, "POST", "auth/otp/send-sign-in-code", [
            "email": email, "callback_url": Self.handler("magic-link-callback")
        ]).nonce
    }

    func signIn(code: String, nonce: String) async throws -> Outcome {
        // Codes are case-insensitive on the web and stored in capitals.
        try await enter { try await self.call(Tokens.self, "POST", "auth/otp/sign-in", ["code": code.uppercased() + nonce]) }
    }

    func signIn(authenticator code: String, attempt: String) async throws -> Outcome {
        try await enter {
            try await self.call(Tokens.self, "POST", "auth/mfa/sign-in", ["type": "totp", "totp": code, "code": attempt])
        }
    }

    func sendPasswordReset(to email: String) async throws {
        struct Empty: Decodable {}
        _ = try await call(Empty.self, "POST", "auth/password/send-reset-code", [
            "email": email, "callback_url": Self.handler("password-reset")
        ])
    }

    func signIn(provider: String) async throws -> Outcome {
        let verifier = Self.random(64), state = Self.random(32)
        let redirect = "\(Self.callbackScheme)://success"
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        let url = Self.base.appending(path: "auth/oauth/authorize/\(provider)").appending(queryItems: [
            .init(name: "client_id", value: project), .init(name: "client_secret", value: key),
            .init(name: "redirect_uri", value: redirect), .init(name: "scope", value: "legacy"),
            .init(name: "state", value: state), .init(name: "grant_type", value: "authorization_code"),
            .init(name: "code_challenge", value: challenge), .init(name: "code_challenge_method", value: "S256"),
            .init(name: "response_type", value: "code"), .init(name: "type", value: "authenticate"),
            .init(name: "error_redirect_uri", value: "\(Self.callbackScheme)://error")
        ])
        let callback = try await WebSignIn.run(url: url, scheme: Self.callbackScheme)
        let values = Dictionary(
            (URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? [])
                .map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first }
        )
        guard let code = values["code"], values["state"] == state else {
            throw Failure(
                code: values["error"] ?? "oauth", message: values["error_description"] ?? "Sign-in was not completed."
            )
        }
        return try await enter {
            try await self.exchange([
                "grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "code_verifier": verifier
            ])
        }
    }

    func signOut() async {
        let ending = session
        store(nil)
        guard let ending else { return }
        // The device forgets the session either way. Ending it remotely is best effort.
        var request = request("DELETE", "auth/sessions/current", access: ending.access)
        request.setValue(ending.refresh, forHTTPHeaderField: "x-stack-refresh-token")
        request.httpBody = Data("{}".utf8)
        request.timeoutInterval = 10
        _ = try? await URLSession.shared.data(for: request)
    }

    private func enter(_ tokens: @escaping @Sendable () async throws -> Tokens) async throws -> Outcome {
        let tokens: Tokens
        do {
            tokens = try await tokens()
        } catch let error as Failure {
            guard let attempt = error.attempt else { throw error }
            return .needsAuthenticator(attempt: attempt)
        }
        let user = try await call(User.self, "GET", "users/me", access: tokens.access_token)
        store(Session(access: tokens.access_token, refresh: tokens.refresh_token, user: user))
        return .signedIn(user)
    }

    // MARK: Transport

    private struct Tokens: Decodable, Sendable {
        let access_token: String
        var refresh_token: String?
    }

    private static func handler(_ page: String) -> String {
        AppConfiguration.web.appending(path: "handler/\(page)").absoluteString
    }

    private static func random(_ length: Int) -> String {
        let letters = Array("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        return String((0..<length).map { _ in letters.randomElement()! })
    }

    private func request(_ method: String, _ path: String, access: String? = nil) -> URLRequest {
        var request = URLRequest(url: Self.base.appending(path: path))
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let headers = [
            "x-stack-project-id": project, "x-stack-publishable-client-key": key, "x-stack-access-type": "client",
            "x-stack-override-error-status": "true", "x-stack-random-nonce": UUID().uuidString,
            "Content-Type": "application/json"
        ]
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.setValue(access, forHTTPHeaderField: "x-stack-access-token")
        return request
    }

    private func call<T: Decodable>(
        _ type: T.Type, _ method: String, _ path: String, _ body: [String: String]? = nil, access: String? = nil
    ) async throws -> T {
        var request = request(method, path, access: access)
        if let body { request.httpBody = try JSONEncoder().encode(body) }
        return try await result(request)
    }

    private func exchange(_ values: [String: String]) async throws -> Tokens {
        var request = request("POST", "auth/oauth/token")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        request.httpBody = Data(values.merging(["client_id": project, "client_secret": key]) { $1 }.map {
            "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")"
        }.joined(separator: "&").utf8)
        return try await result(request)
    }

    private func result<T: Decodable>(_ request: URLRequest) async throws -> T {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        // The override header makes the service answer 200 and report the real status here.
        let status = response.value(forHTTPHeaderField: "x-stack-actual-status").flatMap(Int.init) ?? response.statusCode
        let known = response.value(forHTTPHeaderField: "x-stack-known-error")
        if known == nil, (200..<300).contains(status) {
            return try JSONDecoder().decode(T.self, from: data)
        }
        // An outage is not a rejected session.
        if status >= 500 || status == 429 { throw URLError(.badServerResponse) }
        struct Body: Decodable {
            struct Details: Decodable { var attempt_code: String? }
            var message: String?
            var error_description: String?
            var details: Details?
        }
        let body = try? JSONDecoder().decode(Body.self, from: data)
        throw Failure(
            code: known ?? "http_\(status)",
            message: body?.message ?? body?.error_description ?? "Couldn’t sign in. Try again.",
            attempt: known == "MULTI_FACTOR_AUTHENTICATION_REQUIRED" ? body?.details?.attempt_code : nil
        )
    }
}

/// The system sign-in sheet, sharing the browser's existing provider sessions.
@MainActor
private final class WebSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private var continuation: CheckedContinuation<URL, Error>?

    static func run(url: URL, scheme: String) async throws -> URL {
        let presenter = WebSignIn()
        return try await withCheckedThrowingContinuation { continuation in
            presenter.continuation = continuation
            // The completion holds the presenter, which keeps it alive until the sheet closes.
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { callback, error in
                Task { @MainActor in
                    if let callback {
                        presenter.finish(.success(callback))
                    } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                        presenter.finish(.failure(CancellationError()))
                    } else {
                        presenter.finish(.failure(error ?? URLError(.cancelled)))
                    }
                }
            }
            session.presentationContextProvider = presenter
            presenter.session = session
            if !session.start() { presenter.finish(.failure(URLError(.cannotLoadFromNetwork))) }
        }
    }

    private func finish(_ result: Result<URL, Error>) {
        continuation?.resume(with: result)
        continuation = nil
        session = nil
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }
}
