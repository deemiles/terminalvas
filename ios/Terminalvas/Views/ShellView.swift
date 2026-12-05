import SwiftTerm
import SwiftUI

/// A shell made for the phone: its text in a readable size that wraps, a command box, and the keys a phone
/// keyboard lacks. Output runs through a terminal emulator the Mac's size, so what you read is what's on screen.
struct ShellView: View {
    @EnvironmentObject var model: AppModel
    let terminal: RemoteTerminal
    @StateObject private var shell = ShellText()
    @State private var command = ""
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(shell.lines.enumerated()), id: \.offset) { _, line in
                            Text(line.isEmpty ? " " : line)
                                .font(.system(size: 12.5, design: .monospaced))
                                .foregroundStyle(Color(white: 0.86))
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        Color.clear.frame(height: 6).id("bottom")
                    }
                    .padding(.horizontal, 10)
                    .padding(.top, 8)
                    .textSelection(.enabled)
                }
                .background(Color.black)
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: shell.version) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
            }
            if let error = shell.error {
                Text(error).font(.footnote).foregroundStyle(Theme.exited).padding(6)
            }
            keys
            HStack(spacing: 8) {
                Text("$").font(.system(.body, design: .monospaced)).foregroundStyle(Theme.faint)
                TextField("Command", text: $command)
                    .font(.system(.body, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($typing)
                    .submitLabel(.send)
                    .onSubmit(run)
                Button(action: run) {
                    Image(systemName: "return").font(.system(size: 15, weight: .bold))
                        .frame(width: 36, height: 36)
                        .background(Theme.accent, in: Circle())
                        .foregroundStyle(.black)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.bar)
        }
        .task { await shell.open(model: model, terminalId: terminal.id) }
        .onDisappear { shell.close() }
    }

    private var keys: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                key("⌃C", "\u{03}")
                key("Tab", "\t")
                key("↑", "\u{1b}[A")
                key("↓", "\u{1b}[B")
                key("Esc", "\u{1b}")
                key("⌃D", "\u{04}")
                key("⌃L", "\u{0c}")
                key("⏎", "\r")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
        .background(Theme.panel)
    }

    private func key(_ label: String, _ data: String) -> some View {
        Button {
            model.input(terminal.id, data)
        } label: {
            Text(label)
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Theme.bg, in: RoundedRectangle(cornerRadius: 7))
        }
        .buttonStyle(.plain)
    }

    private func run() {
        model.input(terminal.id, command + "\r")
        command = ""
        typing = true
    }
}

/// The shell's screen and scrollback as plain lines, kept by a terminal emulator with no view.
@MainActor
final class ShellText: ObservableObject, TerminalDelegate {
    @Published private(set) var lines: [String] = []
    /// Bumped on every refresh, so the view can follow the bottom.
    @Published private(set) var version = 0
    @Published var error: String?
    private var terminal: Terminal?
    private weak var model: AppModel?
    private var terminalId: String?
    private var pending = false

    func open(model: AppModel, terminalId: String) async {
        self.model = model
        self.terminalId = terminalId
        do {
            let opened = try await model.openTerminal(terminalId, output: { [weak self] chunk in
                self?.feed(chunk)
            }, exited: { [weak self] in
                self?.feed("\r\n[process exited]\r\n")
            })
            terminal = Terminal(delegate: self, options: TerminalOptions(cols: max(opened.cols, 20), rows: max(opened.rows, 5), scrollback: 3000))
            feed(opened.replay)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func close() {
        if let terminalId { model?.closeTerminal(terminalId) }
    }

    private func feed(_ text: String) {
        terminal?.feed(text: text)
        guard !pending else { return }
        pending = true
        // Many chunks a second while something prints: redraw at most ten times a second.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            self?.pending = false
            self?.refresh()
        }
    }

    private func refresh() {
        guard let terminal else { return }
        let text = String(decoding: terminal.getBufferAsData(kind: .active), as: UTF8.self)
        var all = text.split(separator: "\n", omittingEmptySubsequences: false).map { line -> String in
            // Cells a tab skipped over are empty (NUL); on screen they read as spaces, so ls columns stay apart.
            var s = String(line).replacingOccurrences(of: "\u{0}", with: " ")
            while s.last == " " { s.removeLast() }
            return s
        }
        while all.last?.isEmpty == true { all.removeLast() }
        lines = Array(all.suffix(2000))
        version += 1
    }

    // The Mac's terminal answers the shell's queries; this copy only reads.
    nonisolated func send(source: Terminal, data: ArraySlice<UInt8>) {}
}
