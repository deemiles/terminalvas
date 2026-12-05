import SwiftTerm
import SwiftUI
import UIKit

/// One terminal, live: its output as the Mac shows it, and the keyboard typing into it.
struct TerminalScreen: View {
    @EnvironmentObject var model: AppModel
    let terminalId: String
    @State private var replyText = ""
    @State private var replying = false
    @State private var error: String?

    private var terminal: RemoteTerminal? { model.board.terminal(terminalId) }

    var body: some View {
        VStack(spacing: 0) {
            if let t = terminal, t.waiting, t.live {
                answerBar(t)
            }
            TerminalHost(terminalId: terminalId, error: $error)
                .background(Color.black)
            if let error {
                Text(error).font(.footnote).foregroundStyle(Theme.exited).padding(8)
            }
        }
        .background(Color.black.ignoresSafeArea())
        .navigationTitle(terminal?.name ?? "Terminal")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    if let t = terminal, t.preset == .claude || t.mood != nil {
                        Button { replying = true } label: { Label("Message Claude…", systemImage: "text.bubble") }
                        if !t.live {
                            Button { Task { try? await model.resume(terminalId) } } label: { Label("Resume Claude", systemImage: "play.circle") }
                        }
                    }
                    Button { model.input(terminalId, "\u{03}") } label: { Label("Ctrl-C", systemImage: "stop.circle") }
                    Button { model.input(terminalId, "\u{1b}") } label: { Label("Esc", systemImage: "escape") }
                    if let dir = terminal?.cwd {
                        Button { UIPasteboard.general.string = dir } label: { Label("Copy folder path", systemImage: "doc.on.doc") }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .alert("Message to Claude", isPresented: $replying) {
            TextField("What next?", text: $replyText)
            Button("Send") {
                model.reply(terminalId, replyText)
                replyText = ""
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private func answerBar(_ t: RemoteTerminal) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(t.ask ?? "Claude needs you").font(.callout.weight(.medium)).foregroundStyle(Theme.attention)
            HStack {
                Button("Allow") { model.answer(t.id, allow: true) }.buttonStyle(.borderedProminent).tint(Theme.done)
                Button("Deny") { model.answer(t.id, allow: false) }.buttonStyle(.bordered).tint(Theme.exited)
                Spacer()
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.panel)
    }
}

/// SwiftTerm's view, fed from the Mac. Its width in columns matches the Mac's, so lines wrap the same way.
struct TerminalHost: UIViewRepresentable {
    @EnvironmentObject var model: AppModel
    let terminalId: String
    @Binding var error: String?

    func makeUIView(context: Context) -> FittingTerminalView {
        let tv = FittingTerminalView(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
        tv.terminalDelegate = context.coordinator
        tv.nativeBackgroundColor = .black
        tv.nativeForegroundColor = UIColor(white: 0.86, alpha: 1)
        tv.optionAsMetaKey = true
        context.coordinator.attach(tv)
        return tv
    }

    func updateUIView(_ uiView: FittingTerminalView, context: Context) {}

    static func dismantleUIView(_ uiView: FittingTerminalView, coordinator: Coordinator) {
        coordinator.detach()
    }

    func makeCoordinator() -> Coordinator { Coordinator(model: model, id: terminalId, error: $error) }

    @MainActor
    final class Coordinator: NSObject, TerminalViewDelegate {
        let model: AppModel
        let id: String
        var error: Binding<String?>
        weak var view: FittingTerminalView?

        init(model: AppModel, id: String, error: Binding<String?>) {
            self.model = model
            self.id = id
            self.error = error
        }

        func attach(_ tv: FittingTerminalView) {
            view = tv
            Task {
                do {
                    let open = try await model.openTerminal(id, output: { [weak self] chunk in
                        self?.view?.feed(text: chunk)
                    }, exited: { [weak self] in
                        self?.view?.feed(text: "\r\n\u{1b}[2m[process exited]\u{1b}[0m\r\n")
                    })
                    tv.macCols = open.cols
                    tv.feed(text: open.replay)
                    if open.exited { tv.feed(text: "\r\n\u{1b}[2m[process exited]\u{1b}[0m\r\n") }
                    _ = tv.becomeFirstResponder()
                } catch {
                    self.error.wrappedValue = error.localizedDescription
                }
            }
        }

        func detach() {
            model.closeTerminal(id)
        }

        nonisolated func send(source: TerminalView, data: ArraySlice<UInt8>) {
            let text = String(decoding: data, as: UTF8.self)
            Task { @MainActor in model.input(id, text) }
        }

        nonisolated func sizeChanged(source: TerminalView, newCols: Int, newRows: Int) {}
        nonisolated func setTerminalTitle(source: TerminalView, title: String) {}
        nonisolated func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
        nonisolated func scrolled(source: TerminalView, position: Double) {}
        nonisolated func requestOpenLink(source: TerminalView, link: String, params: [String: String]) {
            if let url = URL(string: link) { Task { @MainActor in UIApplication.shared.open(url) } }
        }
        nonisolated func bell(source: TerminalView) {}
        nonisolated func clipboardCopy(source: TerminalView, content: Data) {
            if let s = String(data: content, encoding: .utf8) { Task { @MainActor in UIPasteboard.general.string = s } }
        }
        nonisolated func clipboardRead(source: TerminalView) -> Data? { nil }
        nonisolated func iTermContent(source: TerminalView, content: ArraySlice<UInt8>) {}
        nonisolated func rangeChanged(source: TerminalView, startY: Int, endY: Int) {}
    }
}

/// Picks the font size at which the Mac's column count fits the phone's width.
final class FittingTerminalView: TerminalView {
    var macCols = 0 {
        didSet { fit() }
    }
    private var fittedWidth: CGFloat = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        if bounds.width != fittedWidth { fit() }
    }

    private func fit() {
        guard macCols > 0, bounds.width > 0 else { return }
        fittedWidth = bounds.width
        let probe = UIFont.monospacedSystemFont(ofSize: 10, weight: .regular)
        let cell = ("W" as NSString).size(withAttributes: [.font: probe]).width / 10
        // Slightly under, so rounding never leaves the last column off screen; never unreadably small.
        let size = max(5, floor((bounds.width - 2) / (CGFloat(macCols) * cell) * 10) / 10)
        if abs(font.pointSize - size) > 0.05 {
            font = UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
        }
    }
}
