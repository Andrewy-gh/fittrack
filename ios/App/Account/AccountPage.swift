import SwiftUI

struct AccountPage: View {
    @Environment(AppModel.self) private var app
    @Environment(AppRouter.self) private var router
    @AppStorage(Appearance.key) private var appearance = Appearance.system
    @State private var page: WebPage?
    @State private var isOpeningBilling = false
    @State private var billingError: String?
    @State private var isSigningOut = false
    private let alerts = AlertCenter.shared

    var body: some View {
        Page {
            VStack(alignment: .leading, spacing: 6) {
                PageTitle("Account settings")
                Text(app.account == nil
                     ? "You’re using the demo. Workouts stay on this iPhone."
                     : "Manage your alerts, billing, profile, and training data.").caption()
            }
            if let user = app.account?.user {
                HStack(spacing: 14) {
                    Image(systemName: "person.crop.circle.fill").font(.largeTitle).foregroundStyle(.faint)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(user.label).font(.headline).lineLimit(1)
                        if let email = user.email, email != user.label { Text(email).caption() }
                    }
                }
                .foregroundStyle(.ink)
                .card()
            } else {
                Button("Sign in") { app.leave() }.buttonStyle(.fit(.primary, large: true, fullWidth: true))
            }
            section("Timer alerts", alerts.isDenied ? "Off in iPhone Settings" : alerts.settings.summary) {
                Button { router.push(.alerts) } label: { Label("Rest alerts and sounds", systemImage: "bell") }
                    .buttonStyle(.fit(.outline))
            }
            section("Appearance", "Follow your iPhone, or keep one look.") {
                Picker("Appearance", selection: $appearance) { ForEach(Appearance.allCases) { Text($0.label).tag($0) } }
                    .pickerStyle(.segmented)
            }
            if let account = app.account {
                section("Connected assistants", "Choose who can read your training data or propose workouts.") {
                    Button("Manage access") { router.push(.assistants) }.buttonStyle(.fit(.outline))
                }
                section("Training Profile", "Check the goals, equipment and preferences the AI coach plans around.") {
                    Button { router.push(.trainingProfile) } label: { Label("Open profile", systemImage: "dumbbell") }
                        .buttonStyle(.fit(.outline))
                }
                section("Billing", "Manage your AI chat subscription, payment method and invoices, or cancel, in Stripe.") {
                    Button { Task { await openBilling(account) } } label: {
                        Label(isOpeningBilling ? "Opening billing..." : "Manage billing", systemImage: "creditcard")
                    }
                    .buttonStyle(.fit(.outline)).disabled(isOpeningBilling)
                    if let billingError { ErrorText(billingError) }
                }
                DeleteChatsCard(chat: account.chat)
                DeleteTrainingCard(api: account.api)
                Button("Sign out") { isSigningOut = true }.buttonStyle(.fit(.outline, large: true, fullWidth: true))
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .sheet(item: $page, onDismiss: { Task { await app.account?.chat.loadAccess(force: true) } }) {
            SafariView(url: $0.url).ignoresSafeArea()
        }
        .confirmationDialog("Sign out?", isPresented: $isSigningOut, titleVisibility: .visible) {
            Button("Sign out") { Task { await app.signOut() } }
        } message: {
            Text(WorkoutSession.shared.draft?.hasContent == true
                 ? "Your unsaved workout stays on this iPhone until you sign in again."
                 : "Your saved workouts stay in your account.")
        }
    }

    private func section(_ title: String, _ detail: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline).accessibilityAddTraits(.isHeader)
                Text(detail).caption()
            }
            content()
        }
        .foregroundStyle(.ink)
        .card()
    }

    private func openBilling(_ account: AppModel.Account) async {
        isOpeningBilling = true
        defer { isOpeningBilling = false }
        do {
            page = WebPage(url: try await account.chat.billingURL("customer-portal-session", query: ["return_to": "settings"]))
            billingError = nil
        } catch {
            billingError = "Could not open billing. Please try again."
        }
    }
}

/// A destructive action behind a checkbox, as in the web settings.
private struct DeletionCard: View {
    let title: String
    let paragraphs: [String]
    let confirmation: String
    let action: String
    let perform: () async throws -> Void
    let failure: String
    @State private var isConfirmed = false
    @State private var isDeleting = false
    @State private var isDone = false
    @State private var hasError = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(.headline).accessibilityAddTraits(.isHeader)
            ForEach(paragraphs, id: \.self) { Text($0).caption() }
            Toggle(confirmation, isOn: $isConfirmed).toggleStyle(.checkbox).font(.subheadline)
            Button { Task { await delete() } } label: {
                Label(isDeleting ? "Deleting..." : isDone ? "Deleted" : action, systemImage: "trash")
            }
            .buttonStyle(.fit(.destructive)).disabled(!isConfirmed || isDeleting)
            if hasError { ErrorText(failure) }
        }
        .foregroundStyle(.ink)
        .card(border: .danger.opacity(0.3))
    }

    private func delete() async {
        isDeleting = true
        hasError = false
        defer { isDeleting = false }
        do {
            try await perform()
            isDone = true
            isConfirmed = false
        } catch {
            hasError = true
        }
    }
}

private struct DeleteChatsCard: View {
    let chat: ChatStore

    var body: some View {
        DeletionCard(
            title: "Data & Privacy",
            paragraphs: [
                """
                Permanently delete all your AI chat conversations, messages and drafts. \
                You can do this without an active AI chat subscription.
                """,
                """
                This keeps your Training Profile values, saved workouts, copied workout-form draft, billing details, and \
                account. Links showing which chat informed your Training Profile are removed.
                """
            ],
            confirmation: "I understand this permanently deletes all of my AI chat history and cannot be undone.",
            action: "Delete all AI chat history", perform: { try await chat.deleteAll() },
            failure: "Could not delete your AI chat history. Please try again."
        )
    }
}

private struct DeleteTrainingCard: View {
    let api: APIClient
    @Environment(AppModel.self) private var app

    var body: some View {
        DeletionCard(
            title: "Delete training data",
            paragraphs: [
                """
                This permanently deletes your FitTrack training data and signs you out. Your sign-in account stays active. \
                Signing in again starts a fresh profile. If you want a copy of your data, contact \
                privacy@fittrack.andrewy.me before deleting.
                """,
                """
                To manage or cancel your subscription separately, open Billing before deleting your data. Deleting data \
                also cancels an active subscription, but does not cancel one already marked unpaid or erase outstanding charges.
                """
            ],
            confirmation: "I understand this deletes my FitTrack app data and signs me out on this device.",
            action: "Delete training data",
            perform: {
                try await api.perform(.delete, "account")
                WorkoutSession.shared.discard()
                await app.signOut()
            },
            failure: "Could not delete your training data. Please try again."
        )
    }
}
