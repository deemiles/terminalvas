import SwiftUI

/// Describe a task; Claude on the Mac plans the agents; look the plan over and start them.
struct TaskView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let workspace: RemoteWorkspace?

    @State private var text = ""
    @State private var folder: String?
    @State private var planned: PlannedTask?
    @State private var dropped: Set<String> = []
    @State private var working = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                if let planned {
                    Section {
                        Text(planned.plan.title).font(.headline)
                        if !planned.plan.why.isEmpty { Text(planned.plan.why).font(.callout).foregroundStyle(.secondary) }
                    }
                    Section("Agents") {
                        ForEach(planned.plan.agents) { a in
                            Toggle(isOn: Binding(get: { !dropped.contains(a.id) }, set: { on in if on { dropped.remove(a.id) } else { dropped.insert(a.id) } })) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(a.name).font(.body.weight(.semibold))
                                    Text(a.job).font(.caption).foregroundStyle(.secondary)
                                    Text("\(a.model) · \(a.access == "read" ? "read-only" : "edits files")\(a.after.isEmpty ? "" : " · after \(a.after.joined(separator: ", "))")")
                                        .font(.caption2).foregroundStyle(.tertiary)
                                }
                            }
                        }
                    }
                } else {
                    Section("Task") {
                        TextField("What needs doing?", text: $text, axis: .vertical)
                            .lineLimit(4...10)
                    }
                    Section("Project folder") {
                        NavigationLink {
                            FolderPicker(start: folder) { folder = $0 }
                        } label: {
                            Text(folder.map(tilde) ?? "Choose…").font(.callout.monospaced())
                        }
                        if let ws = workspace {
                            ForEach(ws.groups.compactMap(\.cwd).uniqued(), id: \.self) { dir in
                                Button(tilde(dir)) { folder = dir }.font(.caption.monospaced())
                            }
                        }
                    }
                }
                if working {
                    HStack { ProgressView(); Text(planned == nil ? "Claude is reading the project and picking the team…" : "Starting…").foregroundStyle(.secondary) }
                }
                if let error { Text(error).foregroundStyle(Theme.exited) }
            }
            .navigationTitle("New task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(planned == nil ? "Cancel" : "Back") {
                        if planned == nil { dismiss() } else { planned = nil }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if let planned {
                        let kept = planned.plan.agents.count - dropped.count
                        Button(kept == 1 ? "Start agent" : "Start \(kept)") { start(planned) }.disabled(working || kept == 0)
                    } else {
                        Button("Plan") { plan() }.disabled(working || text.isEmpty || folder == nil)
                    }
                }
            }
        }
    }

    private func plan() {
        guard let folder else { return }
        working = true
        error = nil
        Task {
            do {
                planned = try await model.planTask(text, cwd: folder)
                dropped = []
            } catch { self.error = error.localizedDescription }
            working = false
        }
    }

    private func start(_ p: PlannedTask) {
        guard let folder else { return }
        working = true
        Task {
            do {
                try await model.startTask(p, text: text, cwd: folder, dropped: Array(dropped))
                dismiss()
            } catch {
                self.error = error.localizedDescription
                working = false
            }
        }
    }
}

extension Array where Element: Hashable {
    func uniqued() -> [Element] {
        var seen = Set<Element>()
        return filter { seen.insert($0).inserted }
    }
}
