import SwiftUI

struct AssistantsPage: View {
    let account: AppModel.Account
    @State private var connections: Resource<AssistantConnections>
    @State private var editing: AssistantConnections.Connection?
    @State private var disconnecting: AssistantConnections.Connection?
    @State private var error: String?
    @State private var isCopied = false

    init(account: AppModel.Account) {
        self.account = account
        let api = account.api
        _connections = State(initialValue: Resource(or: "Couldn't check access.") { try await api.get("assistants") })
    }

    var body: some View {
        Page(refresh: { await connections.load(force: true) }) {
            PageTitle("Connected assistants")
            Text("""
                Signed in to FitTrack as **\(account.user.label)**. Check that this account has your workouts before \
                connecting an assistant.
                """).caption()
            ResourceView(resource: connections) { access in
                if let endpoint = access.endpoint?.nonEmpty { setup(endpoint, access) } else {
                    Notice(text: "Connected assistants aren't available right now.")
                }
                VStack(alignment: .leading, spacing: 14) {
                    SectionTitle("Connections for this account")
                    if (access.connections ?? []).isEmpty { Text("No assistants connected.").caption() }
                    ForEach(access.connections ?? []) { connection in card(connection) }
                    if let error { ErrorText(error) }
                    Text("Disconnecting blocks new requests. It doesn't remove information already shared.").caption()
                }
            }
        }
        .foregroundStyle(.ink)
        .task {
            // An approval happens in a browser, so keep the list current while it is open.
            while !Task.isCancelled {
                await connections.load(force: true)
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .sheet(item: $editing) { connection in
            PermissionsSheet(connection: connection, api: account.api) { await connections.load(force: true) }
        }
        .confirmationDialog(
            "Disconnect \(disconnecting?.client ?? "assistant")?",
            isPresented: Binding { disconnecting != nil } set: { if !$0 { disconnecting = nil } },
            titleVisibility: .visible, presenting: disconnecting
        ) { connection in
            Button("Disconnect", role: .destructive) { Task { await disconnect(connection) } }
        } message: { _ in
            Text("It will lose access to your FitTrack data. It may keep what it already received.")
        }
    }

    private func setup(_ endpoint: String, _ access: AssistantConnections) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("""
                Add this remote MCP server in your assistant and sign in to FitTrack. \
                Manage access for each connection below.
                """).font(.subheadline)
            HStack {
                Text(endpoint).font(.footnote.monospaced()).textSelection(.enabled)
                Spacer()
                Button {
                    UIPasteboard.general.string = endpoint
                    isCopied = true
                } label: { Image(systemName: isCopied ? "checkmark" : "doc.on.doc") }
                    .accessibilityLabel(isCopied ? "Copied" : "Copy address")
            }
            .padding(12).background(.wash, in: RoundedRectangle(cornerRadius: 10))
            Text("""
                Supported assistants: \((access.clients ?? [:]).keys.sorted().joined(separator: ", ")). \
                Try asking “What changed in my training over the last four weeks?”
                """).caption()
        }
        .card()
    }

    private func card(_ connection: AssistantConnections.Connection) -> some View {
        let scopes = connection.scope?.split(separator: " ").map(String.init) ?? []
        return VStack(alignment: .leading, spacing: 8) {
            Text(connection.client ?? "Assistant").font(.headline)
            Text(Permission.all.filter { scopes.contains($0.scope) }.map(\.short).joined(separator: " · ")).font(.subheadline)
            Text(activity(connection)).caption()
            HStack(spacing: 8) {
                if connection.canManage == true, connection.pending != true {
                    Button("Manage permissions") { editing = connection }.buttonStyle(.fit(.outline))
                }
                Button("Disconnect") { disconnecting = connection }.buttonStyle(.fit(.ghost))
            }
            .padding(.top, 4)
        }
        .card()
    }

    private func activity(_ connection: AssistantConnections.Connection) -> String {
        let used = connection.lastUsed?.formatted(date: .abbreviated, time: .shortened) ?? "never"
        let first = connection.pending == true
            ? "Waiting for the assistant to connect" : "Last authenticated request: \(used)"
        let expires = connection.expires.map { " · Expires \($0.formatted(date: .abbreviated, time: .shortened))" } ?? ""
        return first + expires
    }

    private func disconnect(_ connection: AssistantConnections.Connection) async {
        do {
            try await account.api.perform(.delete, "assistants/\(connection.id)")
            error = nil
        } catch {
            self.error = "Disconnect failed. Try again."
        }
        await connections.load(force: true)
    }
}

private struct Permission: Identifiable {
    let scope, short, label, detail: String
    var id: String { scope }

    static let all = [
        Permission(
            scope: "workouts:read", short: "Workouts", label: "Workout history and progress",
            detail: "Your entire workout history, including dates, exercises, sets, reps and weights."
        ),
        Permission(
            scope: "profile:read", short: "Training profile and synced goals", label: "Training profile and synced goals",
            detail: """
                Goals, experience, training location, duration, equipment, avoided exercises and targets, including \
                details saved from FitTrack chat.
                """
        ),
        Permission(
            scope: "drafts:create", short: "Create workout drafts", label: "Create workout drafts",
            detail: """
                Send proposals to Workouts for your review. Only you can start, edit or log them. Drafts stay until you \
                remove them, even after disconnecting.
                """
        )
    ]
}

private struct PermissionsSheet: View {
    let connection: AssistantConnections.Connection
    let api: APIClient
    let onChange: () async -> Void
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<String> = []
    @State private var isSaving = false
    @State private var error: String?

    private var scope: String { Permission.all.map(\.scope).filter(selected.contains).joined(separator: " ") }

    var body: some View {
        FitSheet(title: "Permissions for this \(connection.client ?? "assistant") connection") {
            ForEach(Permission.all) { permission in
                Toggle(isOn: Binding { selected.contains(permission.scope) } set: { isOn in
                    if isOn { selected.insert(permission.scope) } else { selected.remove(permission.scope) }
                }) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(permission.label).font(.subheadline.weight(.medium))
                        Text(permission.detail).caption()
                    }
                }
                .toggleStyle(.checkbox)
            }
            Text(selected.isEmpty
                 ? "Keep at least one permission or disconnect to remove all access."
                 : "This assistant can use the selected permissions on its next request. The expiration date stays the same.")
                .caption()
            if let error { ErrorText(error) }
            Button(isSaving ? "Saving…" : "Save permissions") { Task { await save() } }
                .buttonStyle(.fit(.primary, fullWidth: true))
                .disabled(isSaving || selected.isEmpty || selected == current)
        }
        .onAppear { selected = current }
    }

    private var current: Set<String> { Set(connection.scope?.split(separator: " ").map(String.init) ?? []) }

    private func save() async {
        struct Body: Encodable { let client: String; let expectedVersion: Int; let scope: String }
        isSaving = true
        defer { isSaving = false }
        do {
            try await api.perform(.put, "assistants/\(connection.id)/permissions", body: Body(
                client: connection.client ?? "", expectedVersion: connection.permissionVersion, scope: scope
            ))
            toaster.show("Permissions saved. Refresh the tool list in \(connection.client ?? "your assistant").")
            dismiss()
        } catch {
            self.error = "Couldn't confirm the change. Review the current permissions before trying again."
        }
        await onChange()
    }
}
