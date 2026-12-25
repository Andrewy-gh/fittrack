import SafariServices
import SwiftUI

struct ChatPage: View {
    @Bindable var store: ChatStore
    @Environment(AppRouter.self) private var router
    @Environment(\.scenePhase) private var scenePhase
    @State private var isShowingHistory = false
    @FocusState private var isWriting: Bool

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if store.access != .ready { AccessCard(store: store) }
                    if store.isLoading {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
                    } else if store.messages.isEmpty, store.conversation?.workoutDraft == nil {
                        emptyState
                    } else {
                        transcript
                    }
                    if let error = store.error { Notice(text: error, isError: true) }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: 680, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding(16)
            }
            .scrollDismissesKeyboard(.interactively)
            .defaultScrollAnchor(store.messages.isEmpty ? .top : .bottom)
            .refreshable { await store.refresh() }
            .onChange(of: store.messages.count) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: store.messages.last?.content.count) { proxy.scrollTo("end", anchor: .bottom) }
        }
        .background(.page)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Composer(store: store, isWriting: $isWriting)
                .padding(.bottom, isWriting ? 8 : router.barHeight + 8)
        }
        .navigationTitle(store.conversation?.displayTitle ?? "AI Chat")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button { isShowingHistory = true } label: { Image(systemName: "clock.arrow.circlepath") }
                    .accessibilityLabel("Open chat history")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { store.startNew() } label: { Image(systemName: "square.and.pencil") }
                    .disabled(store.access != .ready || (store.currentID == nil && store.messages.isEmpty))
                    .accessibilityLabel("New Chat")
            }
        }
        .task { await store.loadAccess() }
        .onChange(of: scenePhase) { _, phase in
            // iOS drops the stream in the background. The server keeps writing.
            if phase == .active { Task { await store.refresh() } }
        }
        .sheet(isPresented: $isShowingHistory) { ChatHistorySheet(store: store) }
    }

    private var emptyState: some View {
        VStack(spacing: 20) {
            Text(store.access == .ready ? "What should we train today?" : "Unlock your AI training partner")
                .font(.title2.weight(.semibold)).foregroundStyle(.ink).multilineTextAlignment(.center)
            if store.access == .ready {
                FlowLayout {
                    ForEach(["Build me a 45-min push day", "Plan leg day"], id: \.self) { example in
                        Button(example) {
                            store.prompt = example
                            isWriting = true
                        }
                        .font(.subheadline).foregroundStyle(.faint)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .overlay { Capsule().strokeBorder(.line) }
                    }
                }
            }
            Text("""
                OpenAI or Google Gemini may process your messages and training data. \
                [Privacy details](\(AppConfiguration.web.appending(path: "privacy").absoluteString))
                """)
                .font(.caption).foregroundStyle(.faint).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 90)
    }

    @ViewBuilder private var transcript: some View {
        let lastReply = store.messages.last { $0.role == .assistant }?.id
        ForEach(store.messages) { message in
            MessageView(message: message, onRetry: message.id == lastReply && !store.isResponding ? retry : nil)
        }
        if let conversation = store.conversation, let draft = conversation.workoutDraft {
            WorkoutDraftCard(conversation: conversation, draft: draft)
        }
    }

    private func retry() {
        if let text = store.messages.last(where: { $0.role == .user })?.content { store.send(text) }
    }
}

private struct Composer: View {
    @Bindable var store: ChatStore
    var isWriting: FocusState<Bool>.Binding

    var body: some View {
        let canSend = !store.prompt.trimmed.isEmpty && store.access == .ready && !store.isResponding
        HStack(alignment: .bottom, spacing: 8) {
            TextField(
                "Message", text: $store.prompt,
                prompt: Text("Ask about training, recovery, exercise choices, or FitTrack usage..."), axis: .vertical
            )
            .lineLimit(1...6)
            .focused(isWriting)
            .padding(.vertical, 8)
            .disabled(store.access != .ready)
            Button {
                if store.isResponding { Task { await store.stop() } } else { store.send() }
            } label: {
                Image(systemName: store.isResponding ? "stop.fill" : "arrow.up")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .frame(width: 38, height: 38)
                    .background(.brand, in: Circle())
            }
            .disabled(store.isResponding ? !store.canStop : !canSend)
            .opacity((store.isResponding ? store.canStop : canSend) ? 1 : 0.45)
            .accessibilityLabel(store.isResponding ? "Stop response" : "Send")
        }
        .foregroundStyle(.ink)
        .padding(.leading, 16)
        .padding([.trailing, .vertical], 7)
        .background(.popover, in: RoundedRectangle(cornerRadius: 26))
        .overlay { RoundedRectangle(cornerRadius: 26).strokeBorder(.line) }
        .padding(.horizontal, 16)
        .padding(.top, 6)
    }
}

private struct MessageView: View {
    let message: ChatMessage
    var onRetry: (() -> Void)?
    @State private var isCopied = false

    var body: some View {
        if message.role == .user {
            Text(message.content)
                .font(.subheadline)
                .textSelection(.enabled)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(.wash, in: RoundedRectangle(cornerRadius: 18))
                .foregroundStyle(.ink)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.leading, 60)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                if !message.content.isEmpty { MarkdownText(text: message.content) }
                if message.status == .streaming {
                    ProgressView().controlSize(.small).accessibilityLabel("Writing a reply")
                }
                if let error = message.errorMessage?.nonEmpty { ErrorText(error) }
                if message.status == .stopped { Text("Stopped").font(.caption).foregroundStyle(.faint) }
                if message.status != .streaming, !message.content.isEmpty || message.status == .failed {
                    HStack(spacing: 18) {
                        Button {
                            UIPasteboard.general.string = message.content
                            isCopied = true
                        } label: { Image(systemName: isCopied ? "checkmark" : "doc.on.doc") }
                            .accessibilityLabel(isCopied ? "Copied" : "Copy")
                        if let onRetry {
                            Button(action: onRetry) { Image(systemName: "arrow.counterclockwise") }.accessibilityLabel("Retry")
                        }
                    }
                    .font(.footnote).foregroundStyle(.faint)
                }
            }
        }
    }
}

/// Block Markdown for coach replies. Foundation handles the inline styles.
private struct MarkdownText: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(Array(text.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                let line = Line(line)
                if !line.text.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if let marker = line.marker { Text(marker).foregroundStyle(.faint).monospacedDigit() }
                        Text(line.styled).fontWeight(line.isHeading ? .semibold : nil)
                    }
                    .padding(.leading, CGFloat(line.indent) * 16)
                }
            }
        }
        .font(.subheadline)
        .lineSpacing(3)
        .foregroundStyle(.ink)
        .tint(.brandText)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private struct Line {
        var text: String
        var marker: String?
        var isHeading = false
        var indent = 0

        init(_ raw: String) {
            indent = min(3, raw.prefix { $0 == " " }.count / 2)
            text = raw.trimmed
            if text == "---" || text == "***" {
                text = ""
            } else if let hashes = text.firstMatch(of: #/^#{1,6}\s+/#) {
                isHeading = true
                text.removeSubrange(hashes.range)
            } else if let bullet = text.firstMatch(of: #/^[-*•]\s+/#) {
                marker = "•"
                text.removeSubrange(bullet.range)
            } else if let number = text.firstMatch(of: #/^(\d{1,3}[.)])\s+/#) {
                marker = String(number.output.1)
                text.removeSubrange(number.range)
            }
        }

        var styled: AttributedString {
            let options = AttributedString.MarkdownParsingOptions(
                interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible
            )
            return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
        }
    }
}

private struct WorkoutDraftCard: View {
    let conversation: ChatConversation
    let draft: ChatWorkoutDraft
    @Environment(AppRouter.self) private var router
    @State private var pending: WorkoutDraft?

    var body: some View {
        let status = conversation.draftStatus
        let isSaved = status?.isSaved ?? false
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 5) {
                Text("Workout draft").font(.headline)
                Text(summary).caption()
            }
            ForEach(Array(draft.exercises.enumerated()), id: \.offset) { index, exercise in
                Divider().overlay(.line)
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(index + 1). \(exercise.name)").font(.subheadline.weight(.medium))
                        Spacer()
                        Text(count(exercise.sets.count, "set")).font(.caption).foregroundStyle(.faint)
                    }
                    ForEach(Array(exercise.sets.enumerated()), id: \.offset) { _, set in Text(describe(set)).caption() }
                }
            }
            if let notes = draft.notes?.nonEmpty {
                Divider().overlay(.line)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Notes").font(.subheadline.weight(.medium))
                    Text(notes).font(.subheadline)
                }
            }
            Button(isSaved ? "Saved" : "Open workout draft") {
                let next = draft.workout(conversation: conversation.id, run: status?.sourceRunID, on: .now)
                if !beginWorkout(next) { pending = next }
            }
            .buttonStyle(.fit(.primary, fullWidth: true)).disabled(isSaved)
            if let id = status?.savedWorkoutID {
                Button("Open saved workout") { router.show(.workout(id)) }.buttonStyle(.fit(.outline, fullWidth: true))
            }
        }
        .foregroundStyle(.ink)
        .card()
        .replacesWorkout($pending)
    }

    private var summary: String {
        [
            parseDay(draft.date)?.formatted(.dateTime.month(.abbreviated).day().year()),
            draft.workoutFocus?.replacingOccurrences(of: "_", with: " ").capitalized.nonEmpty,
            count(draft.exercises.count, "exercise"), count(draft.exercises.reduce(0) { $0 + $1.sets.count }, "set")
        ].compactMap { $0 }.joined(separator: " · ")
    }

    private func describe(_ set: WorkoutSet) -> String {
        "\(set.setType == .warmup ? "Warm-up" : "Working"): \(set.reps) reps" + (set.weight.map { " @ \(weightText($0)) lb" } ?? "")
    }
}

// MARK: History

private struct ChatHistorySheet: View {
    let store: ChatStore
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var deleting: ChatConversation?

    var body: some View {
        NavigationStack {
            List {
                Button {
                    store.startNew()
                    dismiss()
                } label: { Label("New Chat", systemImage: "plus") }
                    .disabled(store.access != .ready)
                    .listRowBackground(Color.card)
                Section {
                    ForEach(store.conversations.value ?? []) { conversation in
                        Button {
                            store.open(conversation.id)
                            dismiss()
                        } label: { row(conversation) }
                            .listRowBackground(Color.card)
                            .swipeActions {
                                Button("Delete", systemImage: "trash") { deleting = conversation }.tint(.danger)
                            }
                            .contextMenu {
                                Button("Delete chat", systemImage: "trash", role: .destructive) { deleting = conversation }
                            }
                    }
                } footer: {
                    if store.conversations.value == nil {
                        Text(store.conversations.error ?? "Loading recent chats...")
                    } else if store.conversations.value?.isEmpty == true {
                        Text("No recent chats yet.")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(.page)
            .navigationTitle("Chat history")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .refreshable { await store.conversations.load(force: true) }
            .task { await store.conversations.load() }
            .confirmationDialog(
                "Delete chat?", isPresented: Binding { deleting != nil } set: { if !$0 { deleting = nil } },
                titleVisibility: .visible, presenting: deleting
            ) { conversation in
                Button("Delete chat", role: .destructive) {
                    Task {
                        if let problem = await store.delete(conversation.id) { toaster.show(problem, isError: true) }
                    }
                }
            } message: { conversation in
                Text("""
                    Delete “\(conversation.displayTitle)”? This permanently removes the chat and its messages. \
                    This action cannot be undone.
                    """)
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ conversation: ChatConversation) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(conversation.displayTitle).font(.subheadline.weight(.medium)).foregroundStyle(.ink).lineLimit(1)
                if let date = conversation.lastActivity {
                    Text(date.formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.faint)
                }
            }
            Spacer()
            if conversation.id == store.currentID { Image(systemName: "checkmark").foregroundStyle(.brandText) }
        }
    }
}

// MARK: Access

private struct AccessCard: View {
    let store: ChatStore
    @State private var page: WebPage?
    @State private var isOpening = false
    @State private var error: String?

    var body: some View {
        let status = store.billing.value?.subscription?.status
        VStack(alignment: .leading, spacing: 12) {
            Text("AI Chat").font(.headline)
            Text(message(status)).caption()
            if let used = store.billing.value?.trialUsage {
                Text("\(used.used) of \(used.limit) trial prompts used").font(.subheadline.weight(.medium))
            }
            if let error { ErrorText(error) }
            if store.isConfirmingPayment || store.access == .checking {
                ProgressView()
            } else if store.access == .unavailable {
                Button("Refresh access") { Task { await store.loadAccess(force: true) } }.buttonStyle(.fit(.outline))
            } else if store.access == .blocked {
                Button(isOpening ? "Opening…" : action(status)) { Task { await open(status) } }
                    .buttonStyle(.fit(.primary)).disabled(isOpening)
            }
        }
        .foregroundStyle(.ink)
        .card()
        .sheet(item: $page, onDismiss: { Task { await store.confirmPayment() } }) { SafariView(url: $0.url).ignoresSafeArea() }
    }

    private static let manageable = ["trialing", "active", "past_due", "unpaid"]

    private func message(_ status: String?) -> String {
        if store.isConfirmingPayment { return "Checking access after payment." }
        switch store.access {
        case .checking: return "Checking your AI chat access..."
        case .unavailable: return "Could not confirm billing."
        case .ready: return ""
        case .blocked: break
        }
        switch status {
        case nil: return "Start a trial to use AI chat. The trial includes 30 AI prompts."
        case "past_due", "unpaid": return "AI chat is paused until the payment issue is resolved."
        case "canceled": return "AI chat is blocked because the subscription is canceled."
        case "incomplete": return "AI chat is blocked until Checkout is completed."
        case "incomplete_expired": return "AI chat is blocked because the Checkout session expired."
        default: return "AI chat is blocked until billing is updated."
        }
    }

    private func action(_ status: String?) -> String {
        switch status {
        case let status? where Self.manageable.contains(status): "Manage plan"
        case "incomplete": "Finish Checkout"
        case "incomplete_expired": "Restart Checkout"
        case "canceled": "Restart premium"
        default: "Start 7-day trial"
        }
    }

    private func open(_ status: String?) async {
        isOpening = true
        defer { isOpening = false }
        let isManaging = status.map(Self.manageable.contains) ?? false
        do {
            page = WebPage(url: try await store.billingURL(isManaging ? "customer-portal-session" : "checkout-session"))
            error = nil
        } catch {
            self.error = error.message(or: "Could not open billing. Please try again.")
        }
    }
}

struct WebPage: Identifiable {
    let url: URL
    var id: URL { url }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
