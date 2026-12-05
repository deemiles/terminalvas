import SwiftUI

@main
struct TerminalvasApp: App {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .onOpenURL { url in
                    guard let code = PairingCode(url: url) else { return }
                    Task {
                        do { try await model.pair(code) } catch { model.banner = error.localizedDescription }
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    model.setActive(phase == .active)
                }
                #if DEBUG
                // UI tests pair through the environment instead of the camera.
                .task {
                    if model.macs.isEmpty, let link = ProcessInfo.processInfo.environment["TERMINALVAS_PAIR_URL"],
                       let url = URL(string: link), let code = PairingCode(url: url) {
                        try? await model.pair(code)
                    }
                    // Opens one terminal straight away, for screenshots of its screen.
                    if let open = ProcessInfo.processInfo.environment["TERMINALVAS_OPEN"] {
                        for _ in 0..<40 where model.board.terminal(open) == nil {
                            try? await Task.sleep(nanoseconds: 250_000_000)
                        }
                        model.navigateTo = open
                    }
                    // A scripted walk through the app, for screenshots without UI automation.
                    if ProcessInfo.processInfo.environment["TERMINALVAS_DEMO"] == "1" {
                        try? await Task.sleep(nanoseconds: 5_000_000_000)
                        guard let id = try? await model.create(preset: .shell, workspaceId: nil, groupId: "g1", cwd: nil, command: nil) else { return }
                        try? await Task.sleep(nanoseconds: 3_000_000_000)
                        model.navigateTo = id
                        try? await Task.sleep(nanoseconds: 4_000_000_000)
                        model.input(id, "echo IOS_$((6*7)) && pwd\r")
                    }
                }
                #endif
        }
    }
}

enum Theme {
    static let bg = Color(red: 0.043, green: 0.047, blue: 0.059)
    static let panel = Color(red: 0.078, green: 0.086, blue: 0.106)
    static let accent = Color(red: 0.486, green: 0.549, blue: 1.0)
    static let busy = Color(red: 0.361, green: 0.812, blue: 0.902)
    static let attention = Color(red: 0.961, green: 0.706, blue: 0.290)
    static let done = Color(red: 0.561, green: 0.820, blue: 0.545)
    static let exited = Color(red: 0.937, green: 0.420, blue: 0.451)
    static let faint = Color(white: 0.45)
    static let claude = Color(red: 0.851, green: 0.467, blue: 0.341)

    static func color(hex: String) -> Color {
        var v: UInt64 = 0
        Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&v)
        return Color(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
