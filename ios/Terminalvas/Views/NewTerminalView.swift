import SwiftUI

/// A new terminal: what runs in it, where on the board, in which folder.
struct NewTerminalView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let workspace: RemoteWorkspace?
    let opened: (String) -> Void

    @State private var preset: Preset = .claude
    @State private var groupId: String?
    @State private var folder: String?
    @State private var command = ""
    @State private var working = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Run") {
                    Picker("Run", selection: $preset) {
                        ForEach(Preset.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                if let ws = workspace, !ws.groups.isEmpty {
                    Section("Group") {
                        Picker("Group", selection: $groupId) {
                            Text("None").tag(String?.none)
                            ForEach(ws.groups) { g in Text(g.name).tag(Optional(g.id)) }
                        }
                        .onChange(of: groupId) { _, id in
                            if let cwd = ws.groups.first(where: { $0.id == id })?.cwd { folder = cwd }
                        }
                    }
                }
                Section("Folder") {
                    NavigationLink {
                        FolderPicker(start: folder) { folder = $0 }
                    } label: {
                        Text(folder.map(tilde) ?? "Home folder")
                            .font(.callout.monospaced())
                            .lineLimit(1)
                    }
                }
                Section {
                    TextField(preset == .shell ? "Command to run (optional)" : "Instead of \(preset.label) (optional)", text: $command)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.callout.monospaced())
                }
                if let error {
                    Text(error).foregroundStyle(Theme.exited)
                }
            }
            .navigationTitle("New terminal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Open") { create() }.disabled(working || !model.connected)
                }
            }
        }
    }

    private func create() {
        working = true
        Task {
            do {
                let id = try await model.create(preset: preset, workspaceId: workspace?.id, groupId: groupId, cwd: folder, command: command)
                dismiss()
                opened(id)
            } catch {
                self.error = error.localizedDescription
                working = false
            }
        }
    }
}

func tilde(_ path: String) -> String {
    path.replacingOccurrences(of: "^/Users/[^/]+", with: "~", options: .regularExpression)
}

/// Walks the Mac's folders.
struct FolderPicker: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let start: String?
    let picked: (String) -> Void
    @State private var listing: DirListing?
    @State private var error: String?

    var body: some View {
        List {
            if let listing {
                Section {
                    Button {
                        picked(listing.path)
                        dismiss()
                    } label: {
                        Label("Use \(tilde(listing.path))", systemImage: "checkmark.circle.fill")
                    }
                }
                Section {
                    if listing.path != "/" {
                        Button { load((listing.path as NSString).deletingLastPathComponent) } label: { Label("..", systemImage: "arrow.up") }
                    }
                    ForEach(listing.dirs, id: \.self) { name in
                        Button { load((listing.path as NSString).appendingPathComponent(name)) } label: {
                            Label(name, systemImage: "folder").foregroundStyle(.primary)
                        }
                    }
                }
            } else if let error {
                Text(error).foregroundStyle(Theme.exited)
            } else {
                ProgressView()
            }
        }
        .navigationTitle(listing.map { ($0.path as NSString).lastPathComponent } ?? "Folder")
        .task { load(start) }
    }

    private func load(_ path: String?) {
        Task {
            do { listing = try await model.dirs(path) } catch { self.error = error.localizedDescription }
        }
    }
}
