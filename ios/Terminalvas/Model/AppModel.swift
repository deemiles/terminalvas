import CryptoKit
import Foundation
import SwiftUI
import UIKit

/// Everything the app shows: the paired Macs, the live connection, the board.
@MainActor
final class AppModel: ObservableObject {
    enum Phase: Equatable {
        case noMac
        case connecting
        case connected
        case failed(String)
    }

    @Published private(set) var macs: [PairedMac] = MacStore.load()
    @Published private(set) var currentMacId: String? = UserDefaults.standard.string(forKey: "currentMac")
    @Published private(set) var phase: Phase = .noMac
    @Published private(set) var board: RemoteBoard = .empty
    @Published private(set) var awake = false
    @Published var banner: String?
    /// A terminal the board should open (after creating one from elsewhere, or in the debug demo).
    @Published var navigateTo: String?

    private let phoneKey = PhoneKey.load()
    private var connection: RemoteConnection?
    private var outputSinks: [String: (String) -> Void] = [:]
    private var exitSinks: [String: () -> Void] = [:]
    private var chatSinks: [String: ([ChatItem]) -> Void] = [:]
    private var reconnectTask: Task<Void, Never>?
    private var active = true

    var currentMac: PairedMac? { macs.first { $0.id == currentMacId } ?? macs.first }
    var connected: Bool { phase == .connected }

    init() {
        if currentMac != nil { phase = .connecting }
    }

    // MARK: pairing and connecting

    func pair(_ code: PairingCode) async throws {
        var mac = PairedMac(id: code.id, name: code.n, key: code.k, hosts: code.h, port: code.p, deviceId: nil)
        disconnect()
        phase = .connecting
        let conn = makeConnection(for: mac)
        do {
            let welcome = try await conn.connect(hosts: code.h, first: ["t": "pair", "token": code.t, "name": UIDevice.current.name])
            mac.name = welcome.mac.name
            mac.deviceId = welcome.device.id
            macs.removeAll { $0.id == mac.id }
            macs.append(mac)
            MacStore.save(macs)
            select(mac.id)
            await didConnect(conn)
        } catch {
            phase = macs.isEmpty ? .noMac : .failed(error.localizedDescription)
            throw error
        }
    }

    func select(_ macId: String) {
        currentMacId = macId
        UserDefaults.standard.set(macId, forKey: "currentMac")
    }

    func forget(_ macId: String) {
        if macId == currentMac?.id { disconnect() }
        macs.removeAll { $0.id == macId }
        MacStore.save(macs)
        if currentMacId == macId { currentMacId = macs.first?.id }
        phase = currentMac == nil ? .noMac : .failed("Not connected")
    }

    func connect() async {
        guard let mac = currentMac else {
            phase = .noMac
            return
        }
        if phase == .connected, connection != nil { return }
        reconnectTask?.cancel()
        disconnect()
        phase = .connecting
        let conn = makeConnection(for: mac)
        do {
            _ = try await conn.connect(hosts: mac.hosts, first: ["t": "auth"])
            await didConnect(conn)
        } catch {
            phase = .failed(error.localizedDescription)
            if case RemoteFailure.denied = error { return }
            scheduleReconnect()
        }
    }

    private func makeConnection(for mac: PairedMac) -> RemoteConnection {
        RemoteConnection(
            mac: mac,
            phoneKey: phoneKey,
            onEvent: { [weak self] name, data in Task { @MainActor in self?.handle(name, data) } },
            onClose: { [weak self] error in Task { @MainActor in self?.connectionClosed(error) } }
        )
    }

    private func didConnect(_ conn: RemoteConnection) async {
        connection = conn
        phase = .connected
        if let board = try? await conn.call("board.get", as: RemoteBoard.self) { self.board = board }
        if let awake = try? await conn.call("awake.get", as: Bool.self) { self.awake = awake }
    }

    private func connectionClosed(_ error: Error?) {
        connection = nil
        guard phase == .connected || phase == .connecting else { return }
        phase = .failed((error ?? RemoteFailure.closed).localizedDescription)
        if case RemoteFailure.denied = error ?? RemoteFailure.closed { return }
        scheduleReconnect()
    }

    private func scheduleReconnect() {
        reconnectTask?.cancel()
        guard active else { return }
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            guard !Task.isCancelled else { return }
            await self?.connect()
        }
    }

    func disconnect() {
        reconnectTask?.cancel()
        connection?.close()
        connection = nil
    }

    func setActive(_ on: Bool) {
        active = on
        if on {
            Task { await connect() }
        } else {
            // iOS suspends the app soon anyway; reconnect cleanly when it comes back.
            disconnect()
            if phase == .connected { phase = .connecting }
        }
    }

    // MARK: events

    private func handle(_ name: String, _ data: Data) {
        let decoder = JSONDecoder()
        switch name {
        case "board":
            if let b = try? decoder.decode(RemoteBoard.self, from: data) { board = b }
        case "out":
            struct Out: Decodable { let id: String; let data: String }
            if let o = try? decoder.decode(Out.self, from: data) { outputSinks[o.id]?(o.data) }
        case "chat":
            struct Chat: Decodable { let id: String; let items: [ChatItem] }
            if let c = try? decoder.decode(Chat.self, from: data) { chatSinks[c.id]?(c.items) }
        case "exit":
            struct Exit: Decodable { let id: String }
            if let e = try? decoder.decode(Exit.self, from: data) { exitSinks[e.id]?() }
        case "awake":
            if let on = try? decoder.decode(Bool.self, from: data) { awake = on }
        default:
            break
        }
    }

    // MARK: actions

    private func conn() throws -> RemoteConnection {
        guard let connection else { throw RemoteFailure.closed }
        return connection
    }

    /// Opens a terminal's output; `output` gets every later chunk until `closeTerminal`.
    func openTerminal(_ id: String, output: @escaping (String) -> Void, exited: @escaping () -> Void) async throws -> TermOpen {
        outputSinks[id] = output
        exitSinks[id] = exited
        return try await conn().call("term.open", ["id": id])
    }

    func closeTerminal(_ id: String) {
        outputSinks[id] = nil
        exitSinks[id] = nil
        Task { try? await connection?.fire("term.close", ["id": id]) }
    }

    /// A Claude session as chat items; `changed` gets new and updated ones until `closeChat`.
    func openChat(_ id: String, changed: @escaping ([ChatItem]) -> Void) async throws -> ChatOpened {
        chatSinks[id] = changed
        return try await conn().call("chat.open", ["id": id])
    }

    func closeChat(_ id: String) {
        chatSinks[id] = nil
        Task { try? await connection?.fire("chat.close", ["id": id]) }
    }

    /// Sends a message to the Claude in that terminal.
    func say(_ id: String, _ text: String) {
        Task { try? await connection?.fire("chat.send", ["id": id, "text": text]) }
    }

    func input(_ id: String, _ data: String) {
        Task { try? await connection?.fire("term.input", ["id": id, "data": data]) }
    }

    func create(preset: Preset, workspaceId: String?, groupId: String?, cwd: String?, command: String?) async throws -> String {
        var p: [String: Any] = ["preset": preset.rawValue]
        if let workspaceId { p["workspaceId"] = workspaceId }
        if let groupId { p["groupId"] = groupId }
        if let cwd, !cwd.isEmpty { p["cwd"] = cwd }
        if let command, !command.isEmpty { p["command"] = command }
        return try await conn().call("term.create", p, as: Created.self).id
    }

    func kill(_ id: String) async throws { try await conn().fire("term.kill", ["id": id]) }
    func resume(_ id: String) async throws { try await conn().fire("term.resume", ["id": id]) }

    func answer(_ id: String, allow: Bool) {
        Task { try? await connection?.fire("claude.answer", ["id": id, "answer": ["kind": allow ? "allow" : "deny"]]) }
    }

    func reply(_ id: String, _ text: String) {
        Task { try? await connection?.fire("claude.answer", ["id": id, "answer": ["kind": "reply", "text": text]]) }
    }

    func setAwake(_ on: Bool) {
        awake = on
        Task {
            if let now = try? await connection?.call("awake.set", ["on": on], as: Bool.self) { awake = now }
        }
    }

    func dirs(_ path: String?) async throws -> DirListing {
        try await conn().call("fs.dirs", path.map { ["path": $0] } ?? [:])
    }

    func gitStatus(_ dir: String) async throws -> GitStatus? {
        try await conn().call("git.status", ["dir": dir], as: GitStatus?.self)
    }

    func git(_ dir: String, _ action: [String: Any]) async throws -> GitResult {
        try await conn().call("git.run", ["dir": dir, "action": action])
    }

    func planTask(_ text: String, cwd: String) async throws -> PlannedTask {
        try await conn().call("task.plan", ["text": text, "cwd": cwd])
    }

    func startTask(_ planned: PlannedTask, text: String, cwd: String, dropped: [String]) async throws {
        let plan = try JSONSerialization.jsonObject(with: JSONEncoder().encode(planned.plan))
        try await conn().fire("task.start", ["taskId": planned.taskId, "text": text, "cwd": cwd, "plan": plan, "dropped": dropped])
    }
}
