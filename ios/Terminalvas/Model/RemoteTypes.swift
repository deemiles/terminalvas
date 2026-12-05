import Foundation

// Mirrors src/shared/remote.ts.

enum Preset: String, Codable, CaseIterable, Identifiable {
    case shell, claude, codex, gemini
    var id: String { rawValue }
    var label: String {
        switch self {
        case .shell: return "Terminal"
        case .claude: return "Claude Code"
        case .codex: return "Codex"
        case .gemini: return "Gemini CLI"
        }
    }
}

enum Mood: String, Codable {
    case working, waiting, done, idle, sleeping, away
}

struct RemoteTerminal: Codable, Identifiable, Hashable {
    let id: String
    let session: String?
    let name: String
    let preset: Preset
    let groupId: String?
    let cwd: String?
    let status: String
    let mood: Mood?
    let live: Bool
    let ask: String?
    let prompt: String?
    let unread: Bool

    var exited: Bool { status == "exited" }
    var waiting: Bool { mood == .waiting }
}

struct RemoteGroup: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let color: String
    let cwd: String?
}

struct RemoteWorkspace: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let groups: [RemoteGroup]
    let terminals: [RemoteTerminal]
}

struct RemoteBoard: Codable, Hashable {
    let activeWorkspaceId: String
    let workspaces: [RemoteWorkspace]

    static let empty = RemoteBoard(activeWorkspaceId: "", workspaces: [])

    var terminals: [RemoteTerminal] { workspaces.flatMap(\.terminals) }
    func terminal(_ id: String) -> RemoteTerminal? { terminals.first { $0.id == id } }
    func group(_ id: String?) -> RemoteGroup? { workspaces.flatMap(\.groups).first { $0.id == id } }
}

struct TermOpen: Codable {
    let replay: String
    let end: Int
    let cols: Int
    let rows: Int
    let exited: Bool
}

struct Created: Codable { let id: String }

struct DirListing: Codable {
    let path: String
    let dirs: [String]
}

struct GitFile: Codable, Hashable {
    let path: String
    let code: String
}

struct GitStatus: Codable {
    let branch: String?
    let upstream: String?
    let ahead: Int
    let behind: Int
    let files: [GitFile]
    let truncated: Bool
}

struct GitResult: Codable {
    let ok: Bool
    let output: String
}

struct CrewAgent: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let job: String
    let model: String
    let access: String
    let after: [String]
    let role: String
    let prompt: String
}

struct CrewPlan: Codable, Hashable {
    let title: String
    let why: String
    let agents: [CrewAgent]
}

struct PlannedTask: Codable {
    let taskId: String
    let plan: CrewPlan
}

struct LimitWindow: Codable {
    let usedPercentage: Double
    let resetsAt: Double
}

struct ClaudeLimits: Codable {
    let fiveHour: LimitWindow?
    let sevenDay: LimitWindow?
}

/// What the pairing QR code holds.
struct PairingCode: Codable {
    let v: Int
    let id: String
    let n: String
    let k: String
    let t: String
    let h: [String]
    let p: Int

    init?(url: URL) {
        guard url.scheme == "terminalvas", url.host == "pair",
              let d = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "d" })?.value
        else { return nil }
        var b64 = d.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64), let code = try? JSONDecoder().decode(PairingCode.self, from: data), code.v == 1 else { return nil }
        self = code
    }
}

/// A Mac this phone is paired with.
struct PairedMac: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    /// Base64 raw X25519 public key.
    let key: String
    var hosts: [String]
    var port: Int
    var deviceId: String?
}

struct ChatTool: Codable, Hashable {
    enum Status: String, Codable { case running, ok, error }
    let name: String
    let icon: String
    let title: String
    let detail: String?
    let output: String?
    let status: Status

    var symbol: String {
        switch icon {
        case "doc": return "doc.text"
        case "pencil": return "pencil"
        case "terminal": return "terminal"
        case "search": return "magnifyingglass"
        case "globe": return "globe"
        case "agent": return "person.2"
        case "list": return "checklist"
        default: return "wrench.and.screwdriver"
        }
    }
}

struct ChatItem: Codable, Identifiable, Hashable {
    enum Kind: String, Codable { case user, assistant, tool, note }
    let id: String
    let kind: Kind
    let text: String?
    let tool: ChatTool?
}

struct ChatOpened: Codable {
    let session: String?
    let items: [ChatItem]
}
