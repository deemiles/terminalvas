import SwiftUI

/// A group folder's repository: changes, commit, push, pull.
struct GitView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let dir: String
    let title: String

    @State private var status: GitStatus?
    @State private var loaded = false
    @State private var message = ""
    @State private var running: String?
    @State private var output: GitResult?

    var body: some View {
        NavigationStack {
            List {
                if let s = status {
                    Section {
                        LabeledContent("Branch", value: s.branch ?? "detached HEAD")
                        if let up = s.upstream {
                            LabeledContent("Upstream", value: s.ahead == 0 && s.behind == 0 ? "up to date" : "↑\(s.ahead) ↓\(s.behind) · \(up)")
                        } else {
                            LabeledContent("Upstream", value: "not pushed yet")
                        }
                    }
                    Section(s.files.isEmpty ? "No changes" : "\(s.files.count)\(s.truncated ? "+" : "") changed") {
                        ForEach(s.files, id: \.path) { f in
                            HStack(spacing: 10) {
                                Text(f.code == "?" ? "N" : f.code).font(.caption.monospaced().bold()).foregroundStyle(color(f.code)).frame(width: 14)
                                Text(f.path).font(.caption.monospaced()).lineLimit(1).truncationMode(.head)
                            }
                        }
                    }
                    if !s.files.isEmpty {
                        Section("Commit everything") {
                            TextField("Commit message", text: $message)
                            Button(running == "commit" ? "Committing…" : "Commit \(s.files.count)") { run("commit", ["kind": "commit", "message": message]) }
                                .disabled(message.trimmingCharacters(in: .whitespaces).isEmpty || running != nil)
                        }
                    }
                    Section {
                        Button(running == "pull" ? "Pulling…" : "Pull\(s.behind > 0 ? " \(s.behind)" : "")") { run("pull", ["kind": "pull"]) }
                            .disabled(running != nil || s.upstream == nil)
                        Button(running == "push" ? "Pushing…" : s.upstream == nil ? "Publish branch" : "Push\(s.ahead > 0 ? " \(s.ahead)" : "")") { run("push", ["kind": "push"]) }
                            .disabled(running != nil || s.branch == nil || (s.upstream != nil && s.ahead == 0))
                    }
                } else if loaded {
                    Text("\(tilde(dir)) isn't a git repository.").foregroundStyle(.secondary)
                } else {
                    ProgressView()
                }
                if let output, !output.output.isEmpty {
                    Section {
                        Text(output.output).font(.caption.monospaced()).foregroundStyle(output.ok ? Color.secondary : Theme.exited)
                    }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await refresh() }
            .refreshable { await refresh() }
        }
    }

    private func color(_ code: String) -> Color {
        switch code {
        case "M": return Theme.attention
        case "A", "?": return Theme.done
        case "D", "U": return Theme.exited
        default: return Theme.busy
        }
    }

    private func refresh() async {
        status = try? await model.gitStatus(dir)
        loaded = true
    }

    private func run(_ name: String, _ action: [String: Any]) {
        running = name
        Task {
            output = try? await model.git(dir, action)
            if name == "commit", output?.ok == true { message = "" }
            running = nil
            await refresh()
        }
    }
}
