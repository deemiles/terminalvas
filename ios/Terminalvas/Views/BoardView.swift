import SwiftUI

/// Every terminal on the Mac, by workspace and group; what needs you first.
struct BoardView: View {
    @EnvironmentObject var model: AppModel
    @State private var path: [String] = []
    @State private var creating = false
    @State private var tasking = false
    @State private var pairing = false
    @State private var workspaceId: String?
    @State private var confirmKill: RemoteTerminal?

    private var workspace: RemoteWorkspace? {
        model.board.workspaces.first { $0.id == (workspaceId ?? model.board.activeWorkspaceId) } ?? model.board.workspaces.first
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                statusSection
                if let ws = workspace {
                    let waiting = ws.terminals.filter(\.waiting)
                    if !waiting.isEmpty {
                        Section("Needs you") {
                            ForEach(waiting) { row($0, showAnswer: true) }
                        }
                    }
                    ForEach(ws.groups) { g in
                        let members = ws.terminals.filter { $0.groupId == g.id }
                        Section {
                            ForEach(members) { row($0) }
                            if members.isEmpty {
                                Text("No terminals").foregroundStyle(.secondary)
                            }
                        } header: {
                            GroupHeader(group: g)
                        }
                    }
                    let loose = ws.terminals.filter { t in t.groupId == nil || !ws.groups.contains { $0.id == t.groupId } }
                    if !loose.isEmpty || ws.groups.isEmpty {
                        Section(ws.groups.isEmpty ? "Terminals" : "Not in a group") {
                            ForEach(loose) { row($0) }
                            if loose.isEmpty { Text("No terminals yet").foregroundStyle(.secondary) }
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle(workspace?.name ?? model.currentMac?.name ?? "Terminalvas")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { id in
                TerminalScreen(terminalId: id)
            }
            .toolbar { toolbar }
            .onChange(of: model.navigateTo) { _, id in
                guard let id else { return }
                path = [id]
                model.navigateTo = nil
            }
            .refreshable { await model.connect() }
            .sheet(isPresented: $creating) {
                NewTerminalView(workspace: workspace) { id in path.append(id) }
            }
            .sheet(isPresented: $tasking) {
                TaskView(workspace: workspace)
            }
            .sheet(isPresented: $pairing) {
                NavigationStack { PairView().navigationTitle("Pair a Mac") }
            }
            .confirmationDialog("Close “\(confirmKill?.name ?? "")”?", isPresented: Binding(get: { confirmKill != nil }, set: { if !$0 { confirmKill = nil } }), titleVisibility: .visible) {
                Button("Close terminal", role: .destructive) {
                    if let t = confirmKill { Task { try? await model.kill(t.id) } }
                }
            } message: {
                Text("Whatever runs in it stops.")
            }
        }
    }

    @ViewBuilder private var statusSection: some View {
        switch model.phase {
        case .connected:
            EmptyView()
        case .connecting:
            Section { Label("Connecting to \(model.currentMac?.name ?? "the Mac")…", systemImage: "antenna.radiowaves.left.and.right").foregroundStyle(.secondary) }
        case .failed(let message):
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Not connected", systemImage: "wifi.exclamationmark").foregroundStyle(Theme.attention)
                    Text(message).font(.footnote).foregroundStyle(.secondary)
                    Button("Try again") { Task { await model.connect() } }
                }
            }
        case .noMac:
            EmptyView()
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Menu {
                if model.board.workspaces.count > 1 {
                    Section("Workspace") {
                        ForEach(model.board.workspaces) { ws in
                            Button { workspaceId = ws.id } label: {
                                if ws.id == workspace?.id { Label(ws.name, systemImage: "checkmark") } else { Text(ws.name) }
                            }
                        }
                    }
                }
                Section("Mac") {
                    ForEach(model.macs) { mac in
                        Button {
                            model.select(mac.id)
                            Task { model.disconnect(); await model.connect() }
                        } label: {
                            if mac.id == model.currentMac?.id { Label(mac.name, systemImage: "checkmark") } else { Text(mac.name) }
                        }
                    }
                    Button { pairing = true } label: { Label("Pair another Mac", systemImage: "plus") }
                    if let mac = model.currentMac {
                        Button(role: .destructive) { model.forget(mac.id) } label: { Label("Forget \(mac.name)", systemImage: "trash") }
                    }
                }
            } label: {
                Image(systemName: model.connected ? "desktopcomputer" : "desktopcomputer.trianglebadge.exclamationmark")
            }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button {
                model.setAwake(!model.awake)
            } label: {
                Image(systemName: model.awake ? "cup.and.saucer.fill" : "cup.and.saucer")
                    .foregroundStyle(model.awake ? Theme.claude : .secondary)
            }
            .accessibilityLabel(model.awake ? "Let the Mac sleep" : "Keep the Mac awake")
            .disabled(!model.connected)
            Menu {
                ForEach(Preset.allCases) { p in
                    Button(p.label) {
                        Task {
                            if let id = try? await model.create(preset: p, workspaceId: workspace?.id, groupId: nil, cwd: nil, command: nil) { path.append(id) }
                        }
                    }
                }
                Divider()
                Button { creating = true } label: { Label("New terminal in…", systemImage: "folder") }
                Button { tasking = true } label: { Label("New task…", systemImage: "sparkles") }
            } label: {
                Image(systemName: "plus.circle.fill")
            }
            .accessibilityIdentifier("new")
            .disabled(!model.connected)
        }
    }

    private func row(_ t: RemoteTerminal, showAnswer: Bool = false) -> some View {
        NavigationLink(value: t.id) {
            TerminalRow(terminal: t, showAnswer: showAnswer)
        }
        .listRowBackground(Theme.panel)
        .swipeActions {
            Button(role: .destructive) { confirmKill = t } label: { Label("Close", systemImage: "xmark") }
        }
    }
}

struct TerminalRow: View {
    @EnvironmentObject var model: AppModel
    let terminal: RemoteTerminal
    var showAnswer = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                StatusDot(terminal: terminal)
                VStack(alignment: .leading, spacing: 2) {
                    Text(terminal.name).font(.body.weight(.medium)).lineLimit(1)
                    if let sub = terminal.ask ?? terminal.prompt {
                        Text(sub).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                    } else if let cwd = terminal.cwd {
                        Text(cwd.replacingOccurrences(of: "^/Users/[^/]+", with: "~", options: .regularExpression))
                            .font(.caption.monospaced()).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if terminal.unread {
                    Text("New").font(.caption2.bold()).padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Theme.done.opacity(0.2), in: Capsule()).foregroundStyle(Theme.done)
                }
            }
            if showAnswer && terminal.live {
                HStack {
                    Button("Allow") { model.answer(terminal.id, allow: true) }
                        .buttonStyle(.borderedProminent).tint(Theme.done)
                    Button("Deny") { model.answer(terminal.id, allow: false) }
                        .buttonStyle(.bordered).tint(Theme.exited)
                }
                .font(.callout.weight(.semibold))
            }
        }
        .padding(.vertical, 2)
    }
}

struct StatusDot: View {
    let terminal: RemoteTerminal

    var body: some View {
        ZStack {
            if terminal.preset == .claude || terminal.mood != nil {
                Image(systemName: icon).foregroundStyle(color).font(.system(size: 15, weight: .semibold))
            } else {
                Circle().fill(color).frame(width: 9, height: 9)
            }
        }
        .frame(width: 22)
    }

    private var icon: String {
        switch terminal.mood {
        case .working: return "sparkle"
        case .waiting: return "exclamationmark.circle.fill"
        case .done: return "checkmark.circle.fill"
        case .sleeping: return "moon.zzz.fill"
        case .idle: return "circle.fill"
        case .away, .none: return "circle.dashed"
        }
    }

    private var color: Color {
        if terminal.exited { return Theme.exited }
        switch terminal.mood {
        case .working: return Theme.busy
        case .waiting: return Theme.attention
        case .done: return Theme.done
        case .idle: return Theme.claude
        case .sleeping, .away: return Theme.faint
        case .none: return terminal.status == "busy" ? Theme.busy : terminal.status == "attention" ? Theme.attention : Theme.faint
        }
    }
}

struct GroupHeader: View {
    let group: RemoteGroup
    @State private var showGit = false

    var body: some View {
        HStack(spacing: 8) {
            RoundedRectangle(cornerRadius: 3).fill(Theme.color(hex: group.color)).frame(width: 10, height: 10)
            Text(group.name)
            Spacer()
            if let cwd = group.cwd {
                Button {
                    showGit = true
                } label: {
                    Image(systemName: "arrow.triangle.branch")
                }
                .sheet(isPresented: $showGit) { GitView(dir: cwd, title: group.name) }
            }
        }
    }
}
