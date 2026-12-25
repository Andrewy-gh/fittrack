import SwiftUI

struct WelcomePage: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                VStack(spacing: 12) {
                    Text("FITTRACK").font(.headline.weight(.heavy)).kerning(1).foregroundStyle(.brandText)
                    Text("Lift. Log. Rest.").font(.system(size: 36, weight: .bold)).accessibilityAddTraits(.isHeader)
                    Text("Track history and goals, with rest timers that reach your Lock Screen.")
                        .foregroundStyle(.faint).multilineTextAlignment(.center)
                }
                .padding(.top, 56)
                if let notice = app.notice { Notice(text: notice) }
                SignInForm()
                VStack(spacing: 8) {
                    Button("Try the workout demo") { app.tryDemo() }.buttonStyle(.fit(.outline, large: true, fullWidth: true))
                    Text("No account needed to try.").caption()
                }
                Link("Privacy", destination: AppConfiguration.web.appending(path: "privacy"))
                    .font(.footnote).foregroundStyle(.faint)
            }
            .foregroundStyle(.ink)
            .frame(maxWidth: 420)
            .frame(maxWidth: .infinity)
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

private struct SignInForm: View {
    private enum Step: Equatable {
        case start
        case password(isNew: Bool)
        case code(nonce: String)
        case authenticator(attempt: String)
    }

    @Environment(AppModel.self) private var app
    /// Nil until the project’s sign-in options are known.
    @State private var methods: StackAuth.Methods?
    @State private var step = Step.start
    @State private var email = ""
    @State private var password = ""
    @State private var code = ""
    @State private var isWorking = false
    @State private var error: String?
    @State private var message: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            switch step {
            case .start:
                if let methods {
                    start(methods)
                } else if let error {
                    ErrorText(error)
                    Button("Try again") { Task { await load() } }.buttonStyle(.fit(.outline, large: true, fullWidth: true))
                } else {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 48).accessibilityLabel("Loading sign-in options")
                }
            case .password(let isNew): passwordStep(isNew: isNew)
            case .code(let nonce):
                codeStep("Enter the code sent to \(email).", length: 6) { try await app.auth.signIn(code: $0, nonce: nonce) }
            case .authenticator(let attempt):
                codeStep("Enter the code from your authenticator app.", length: 6) {
                    try await app.auth.signIn(authenticator: $0, attempt: attempt)
                }
            }
            if let message { Text(message).caption() }
            if methods != nil, let error { ErrorText(error) }
            if step != .start {
                Button("Back") {
                    step = .start
                    error = nil
                    message = nil
                    code = ""
                    password = ""
                }
                .buttonStyle(.fit(.ghost, fullWidth: true))
            }
        }
        .card(18)
        .disabled(isWorking)
        .overlay { if isWorking { ProgressView() } }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            methods = try await app.auth.methods()
        } catch where error.isCancellation {
            // The page is closing.
        } catch {
            self.error = error.message(or: "Couldn’t load the sign-in options.")
        }
    }

    @ViewBuilder private func start(_ methods: StackAuth.Methods) -> some View {
        ForEach(methods.providers, id: \.self) { provider in
            Button("Continue with \(providerName(provider))") { attempt { try await app.auth.signIn(provider: provider) } }
                .buttonStyle(.fit(.outline, large: true, fullWidth: true))
        }
        if methods.password || methods.code {
            VStack(alignment: .leading, spacing: 6) {
                Text("Email").font(.subheadline.weight(.medium))
                TextField("Email", text: $email)
                    .keyboardType(.emailAddress).textContentType(.username)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .input()
            }
        }
        if methods.password {
            Button("Continue with password") { step = .password(isNew: false) }
                .buttonStyle(.fit(.primary, large: true, fullWidth: true)).disabled(!hasEmail)
        }
        if methods.code {
            Button("Email me a code") {
                perform {
                    let nonce = try await app.auth.sendCode(to: email.trimmed)
                    step = .code(nonce: nonce)
                }
            }
            .buttonStyle(.fit(methods.password ? .outline : .primary, large: true, fullWidth: true)).disabled(!hasEmail)
        }
    }

    @ViewBuilder private func passwordStep(isNew: Bool) -> some View {
        Text(isNew ? "Create an account" : "Sign in").font(.headline)
        Text(email).caption()
        SecureField("Password", text: $password).textContentType(isNew ? .newPassword : .password).input()
            .submitLabel(.go).onSubmit { enter(isNew) }
        Button(isNew ? "Create account" : "Sign in") { enter(isNew) }
            .buttonStyle(.fit(.primary, large: true, fullWidth: true)).disabled(password.isEmpty)
        HStack {
            if methods?.signUp == true {
                Button(isNew ? "I have an account" : "Create an account") { step = .password(isNew: !isNew) }
            }
            Spacer()
            if !isNew {
                Button("Forgot password?") {
                    perform {
                        try await app.auth.sendPasswordReset(to: email.trimmed)
                        message = "Check \(email) for a link to reset your password."
                    }
                }
            }
        }
        .font(.subheadline)
    }

    private func enter(_ isNew: Bool) {
        attempt {
            isNew
                ? try await app.auth.signUp(email: email.trimmed, password: password)
                : try await app.auth.signIn(email: email.trimmed, password: password)
        }
    }

    @ViewBuilder private func codeStep(
        _ prompt: String, length: Int, signIn: @escaping (String) async throws -> StackAuth.Outcome
    ) -> some View {
        Text(prompt).caption()
        TextField("Code", text: $code)
            .textContentType(.oneTimeCode).textInputAutocapitalization(.characters).autocorrectionDisabled()
            .font(.title2.monospaced()).multilineTextAlignment(.center).input()
        Button("Continue") { attempt { try await signIn(code.trimmed) } }
            .buttonStyle(.fit(.primary, large: true, fullWidth: true)).disabled(code.trimmed.count != length)
    }

    private var hasEmail: Bool { email.trimmed.contains("@") }

    private func providerName(_ id: String) -> String {
        ["github": "GitHub", "linkedin": "LinkedIn", "x": "X"][id] ?? id.capitalized
    }

    private func attempt(_ signIn: @escaping () async throws -> StackAuth.Outcome) {
        perform {
            switch try await signIn() {
            case .signedIn(let user): app.enter(user)
            case .needsAuthenticator(let attempt):
                code = ""
                step = .authenticator(attempt: attempt)
            }
        }
    }

    private func perform(_ action: @escaping () async throws -> Void) {
        isWorking = true
        error = nil
        message = nil
        Task {
            defer { isWorking = false }
            do {
                try await action()
            } catch where error.isCancellation {
                // Closing the sign-in sheet isn't an error.
            } catch {
                self.error = error.message(or: "Couldn’t sign in. Try again.")
            }
        }
    }
}
