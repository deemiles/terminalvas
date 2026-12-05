import SwiftUI

/// A Claude session as a conversation: what you asked, what Claude said, each tool it used as one line,
/// its question as a card, and a message box.
struct ChatView: View {
    @EnvironmentObject var model: AppModel
    let terminal: RemoteTerminal
    @StateObject private var chat = ChatFeed()
    @State private var draft = ""
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        if chat.items.isEmpty {
                            emptyState
                        }
                        ForEach(chat.items) { item in
                            ChatRow(item: item).id(item.id)
                        }
                        if terminal.mood == .working {
                            WorkingRow().id("working")
                        }
                        Color.clear.frame(height: 4).id("bottom")
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 10)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: chat.items.last) { _, _ in
                    withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("bottom", anchor: .bottom) }
                }
                .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            if terminal.waiting && terminal.live {
                PermissionCard(terminal: terminal)
            }
            if terminal.live {
                composer
            } else {
                resumeBar
            }
        }
        .background(Theme.bg)
        .task(id: terminal.session) { await chat.open(model: model, terminalId: terminal.id) }
        .onDisappear { chat.close() }
    }

    @ViewBuilder private var emptyState: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let error = chat.error {
                Text(error).foregroundStyle(Theme.exited)
            } else if terminal.session == nil {
                Text(terminal.live ? "Claude is starting…" : "No Claude conversation in this terminal yet.")
                    .foregroundStyle(.secondary)
                if !terminal.live {
                    Button("Start Claude") { model.input(terminal.id, "claude\r") }
                        .buttonStyle(.borderedProminent)
                }
            } else {
                ProgressView()
            }
        }
        .padding(.vertical, 30)
        .frame(maxWidth: .infinity)
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if terminal.mood == .working {
                Button {
                    model.input(terminal.id, "\u{1b}")
                } label: {
                    Image(systemName: "stop.fill").font(.system(size: 14, weight: .bold))
                        .frame(width: 36, height: 36)
                        .background(Theme.exited.opacity(0.2), in: Circle())
                        .foregroundStyle(Theme.exited)
                }
                .accessibilityLabel("Stop Claude")
            }
            TextField("Message Claude", text: $draft, axis: .vertical)
                .lineLimit(1...6)
                .focused($typing)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Theme.panel, in: RoundedRectangle(cornerRadius: 20))
            Button {
                send()
            } label: {
                Image(systemName: "arrow.up").font(.system(size: 15, weight: .bold))
                    .frame(width: 36, height: 36)
                    .background(canSend ? Theme.accent : Theme.panel, in: Circle())
                    .foregroundStyle(canSend ? Color.black : Theme.faint)
            }
            .disabled(!canSend)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(.bar)
    }

    /// Claude isn't running in the terminal: pick the conversation back up instead of typing into the shell.
    private var resumeBar: some View {
        HStack {
            Text(terminal.session == nil ? "Claude isn't running" : "Claude has stopped").foregroundStyle(.secondary)
            Spacer()
            Button(terminal.session == nil ? "Start Claude" : "Resume") {
                if terminal.session == nil { model.input(terminal.id, "claude\r") } else { Task { try? await model.resume(terminal.id) } }
            }
            .buttonStyle(.borderedProminent)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private var canSend: Bool { terminal.live && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        model.say(terminal.id, text)
    }
}

/// The open chat: the items so far, upserted as the Mac sends changes.
@MainActor
final class ChatFeed: ObservableObject {
    @Published private(set) var items: [ChatItem] = []
    @Published var error: String?
    private weak var model: AppModel?
    private var terminalId: String?

    func open(model: AppModel, terminalId: String) async {
        self.model = model
        self.terminalId = terminalId
        do {
            let opened = try await model.openChat(terminalId) { [weak self] changed in self?.upsert(changed) }
            items = opened.items
            error = nil
        } catch {
            // A Mac on Terminalvas older than 0.3.1 has no chat.
            self.error = error.localizedDescription.contains("Unknown method")
                ? "The chat needs a newer Terminalvas on the Mac. Update it there (Terminalvas → Check for Updates…), or use Simple or Terminal above."
                : error.localizedDescription
        }
    }

    func close() {
        if let terminalId { model?.closeChat(terminalId) }
    }

    private func upsert(_ changed: [ChatItem]) {
        var next = items
        for item in changed {
            if let i = next.firstIndex(where: { $0.id == item.id }) { next[i] = item } else { next.append(item) }
        }
        items = next
    }
}

struct ChatRow: View {
    let item: ChatItem
    @State private var open = false

    var body: some View {
        switch item.kind {
        case .user:
            HStack {
                Spacer(minLength: 40)
                Text(item.text ?? "")
                    .padding(.horizontal, 13)
                    .padding(.vertical, 9)
                    .background(Theme.accent.opacity(0.22), in: RoundedRectangle(cornerRadius: 18))
                    .textSelection(.enabled)
            }
        case .assistant:
            Text(markdown(item.text ?? ""))
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
                .padding(.vertical, 2)
        case .note:
            Text(item.text ?? "")
                .font(.caption)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
        case .tool:
            if let tool = item.tool { toolRow(tool) }
        }
    }

    private func toolRow(_ tool: ChatTool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                if tool.detail != nil || tool.output != nil { withAnimation(.snappy) { open.toggle() } }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: tool.symbol)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 16)
                    Text(tool.title)
                        .font(.callout)
                        .lineLimit(open ? nil : 1)
                        .foregroundStyle(.primary.opacity(0.85))
                    Spacer(minLength: 4)
                    switch tool.status {
                    case .running: ProgressView().controlSize(.mini)
                    case .ok: Image(systemName: "checkmark").font(.caption2.bold()).foregroundStyle(Theme.done)
                    case .error: Image(systemName: "xmark").font(.caption2.bold()).foregroundStyle(Theme.exited)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                VStack(alignment: .leading, spacing: 8) {
                    if let detail = tool.detail { CodeBlock(text: detail, diff: tool.icon == "pencil") }
                    if let output = tool.output, !output.isEmpty { CodeBlock(text: output, diff: false) }
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Theme.panel, in: RoundedRectangle(cornerRadius: 10))
    }

    private func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}

struct CodeBlock: View {
    let text: String
    let diff: Bool

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(text.split(separator: "\n", omittingEmptySubsequences: false).prefix(300).enumerated()), id: \.offset) { _, line in
                    Text(String(line).isEmpty ? " " : String(line))
                        .foregroundStyle(color(line))
                }
            }
            .font(.system(size: 11.5, design: .monospaced))
            .padding(8)
        }
        .background(Color.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 8))
        .textSelection(.enabled)
    }

    private func color(_ line: Substring) -> Color {
        guard diff else { return .secondary }
        if line.hasPrefix("+ ") { return Theme.done }
        if line.hasPrefix("- ") { return Theme.exited }
        return .secondary
    }
}

struct WorkingRow: View {
    var body: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text("Claude is working…").font(.callout).foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

/// Claude's question, with the answers as big buttons.
struct PermissionCard: View {
    @EnvironmentObject var model: AppModel
    let terminal: RemoteTerminal

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(terminal.ask ?? "Claude needs you", systemImage: "hand.raised.fill")
                .font(.callout.weight(.semibold))
                .foregroundStyle(Theme.attention)
            HStack(spacing: 10) {
                Button {
                    model.answer(terminal.id, allow: true)
                } label: {
                    Text("Allow").frame(maxWidth: .infinity).padding(.vertical, 4)
                }
                .buttonStyle(.borderedProminent).tint(Theme.done)
                Button {
                    model.answer(terminal.id, allow: false)
                } label: {
                    Text("Deny").frame(maxWidth: .infinity).padding(.vertical, 4)
                }
                .buttonStyle(.bordered).tint(Theme.exited)
            }
            .font(.body.weight(.semibold))
        }
        .padding(14)
        .background(Theme.attention.opacity(0.12))
    }
}
