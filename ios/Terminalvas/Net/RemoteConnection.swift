import CryptoKit
import Foundation

/// One encrypted connection to a Mac: handshake, requests with answers, and events.
final class RemoteConnection: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    typealias EventHandler = (_ name: String, _ data: Data) -> Void

    private let mac: PairedMac
    private let phoneKey: Curve25519.KeyAgreement.PrivateKey
    private var session: URLSession!
    private var task: URLSessionWebSocketTask?
    private var send: FrameCipher?
    private var recv: FrameCipher?
    private var nextId = 1
    private var pending: [Int: CheckedContinuation<Data, Error>] = [:]
    private let lock = NSLock()
    private var onEvent: EventHandler
    private var onClose: (Error?) -> Void
    private var closed = false

    init(mac: PairedMac, phoneKey: Curve25519.KeyAgreement.PrivateKey, onEvent: @escaping EventHandler, onClose: @escaping (Error?) -> Void) {
        self.mac = mac
        self.phoneKey = phoneKey
        self.onEvent = onEvent
        self.onClose = onClose
        super.init()
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 8
        session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }

    struct Welcome: Decodable {
        struct Mac: Decodable { let id: String; let name: String }
        struct Device: Decodable { let id: String; let name: String }
        let mac: Mac
        let device: Device
    }

    /// Tries each address the Mac might have; `first` is the first sealed message (`auth` or `pair`).
    func connect(hosts: [String], first: [String: Any]) async throws -> Welcome {
        var lastError: Error = RemoteFailure.unreachable
        for host in hosts {
            do {
                return try await connect(host: host, first: first)
            } catch let failure as RemoteFailure {
                if case .denied = failure { throw failure }
                lastError = failure
            } catch {
                lastError = error
            }
        }
        throw lastError is RemoteFailure ? lastError : RemoteFailure.unreachable
    }

    private func connect(host: String, first: [String: Any]) async throws -> Welcome {
        let bracketed = host.contains(":") ? "[\(host)]" : host
        guard let url = URL(string: "ws://\(bracketed):\(mac.port)/v1") else { throw RemoteFailure.unreachable }
        let task = session.webSocketTask(with: url)
        self.task = task
        task.resume()

        let ephemeral = Curve25519.KeyAgreement.PrivateKey()
        let hello: [String: Any] = ["t": "hello", "v": 1, "e": ephemeral.publicKey.rawRepresentation.base64EncodedString(), "s": phoneKey.publicKey.rawRepresentation.base64EncodedString()]
        try await withTimeout(4) { try await task.send(.string(String(data: try JSONSerialization.data(withJSONObject: hello), encoding: .utf8)!)) }

        guard case .string(let text) = try await withTimeout(6, { try await task.receive() }),
              let reply = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let e = reply["e"] as? String, let macEph = Data(base64Encoded: e),
              let macStatic = Data(base64Encoded: mac.key)
        else { throw RemoteFailure.protocolError("Unexpected hello") }

        let keys = try SecureChannel.deriveKeys(
            phoneStatic: phoneKey,
            phoneEphemeral: ephemeral,
            macStatic: try .init(rawRepresentation: macStatic),
            macEphemeral: try .init(rawRepresentation: macEph)
        )
        send = FrameCipher(key: keys.toMac)
        recv = FrameCipher(key: keys.toPhone)
        try await sendSealed(first)

        // Opening the Mac's first frame proves it holds the key from the QR code.
        guard case .data(let frame) = try await withTimeout(6, { try await task.receive() }) else { throw RemoteFailure.protocolError("Expected a sealed frame") }
        let opened: Data
        do { opened = try recv!.open(frame) } catch { throw RemoteFailure.protocolError("This isn't the Mac you paired with") }
        let msg = try JSONSerialization.jsonObject(with: opened) as? [String: Any] ?? [:]
        if msg["t"] as? String == "denied" { throw RemoteFailure.denied(msg["reason"] as? String ?? "The Mac refused the connection.") }
        guard msg["t"] as? String == "welcome" else { throw RemoteFailure.protocolError("Expected welcome") }
        let welcome = try JSONDecoder().decode(Welcome.self, from: opened)
        listen()
        return welcome
    }

    private func sendSealed(_ obj: Any) async throws {
        guard let task, let send else { throw RemoteFailure.closed }
        let data = try JSONSerialization.data(withJSONObject: obj)
        let frame = try lock.withLock { try send.seal(data) }
        try await task.send(.data(frame))
    }

    private func listen() {
        task?.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(.data(let frame)):
                do {
                    let plain = try self.recv!.open(frame)
                    self.dispatch(plain)
                    self.listen()
                } catch {
                    self.finish(RemoteFailure.protocolError("Bad frame"))
                }
            case .success:
                self.listen()
            case .failure(let error):
                self.finish(error)
            }
        }
    }

    private func dispatch(_ plain: Data) {
        guard let msg = try? JSONSerialization.jsonObject(with: plain) as? [String: Any] else { return }
        if let ev = msg["ev"] as? String {
            let d = msg["d"].flatMap { try? JSONSerialization.data(withJSONObject: $0, options: .fragmentsAllowed) } ?? Data("null".utf8)
            onEvent(ev, d)
            return
        }
        guard let id = msg["id"] as? Int else { return }
        let cont = lock.withLock { pending.removeValue(forKey: id) }
        if let e = msg["e"] as? String {
            cont?.resume(throwing: RemoteFailure.server(e))
        } else {
            let r = msg["r"].flatMap { try? JSONSerialization.data(withJSONObject: $0, options: .fragmentsAllowed) } ?? Data("null".utf8)
            cont?.resume(returning: r)
        }
    }

    /// Calls a method and decodes its result.
    func call<T: Decodable>(_ method: String, _ params: [String: Any] = [:], as type: T.Type = T.self) async throws -> T {
        let data = try await callRaw(method, params)
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// For methods whose result doesn't matter.
    func fire(_ method: String, _ params: [String: Any] = [:]) async throws {
        _ = try await callRaw(method, params)
    }

    private func callRaw(_ method: String, _ params: [String: Any]) async throws -> Data {
        let id = lock.withLock { () -> Int in
            defer { nextId += 1 }
            return nextId
        }
        return try await withCheckedThrowingContinuation { cont in
            lock.withLock { pending[id] = cont }
            Task {
                do {
                    try await sendSealed(["id": id, "m": method, "p": params])
                } catch {
                    if let c = lock.withLock({ pending.removeValue(forKey: id) }) { c.resume(throwing: error) }
                }
            }
        }
    }

    private func finish(_ error: Error?) {
        let waiting = lock.withLock { () -> [CheckedContinuation<Data, Error>] in
            if closed { return [] }
            closed = true
            defer { pending.removeAll() }
            return Array(pending.values)
        }
        for c in waiting { c.resume(throwing: RemoteFailure.closed) }
        task?.cancel(with: .normalClosure, reason: nil)
        onClose(error)
    }

    func close() {
        onClose = { _ in }
        finish(nil)
        session.invalidateAndCancel()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        if closeCode.rawValue == 4003 { finish(RemoteFailure.denied("This phone is no longer paired with the Mac.")) } else { finish(RemoteFailure.closed) }
    }
}

/// Runs an async operation, failing with `.unreachable` if it takes longer than `seconds`.
func withTimeout<T: Sendable>(_ seconds: Double, _ op: @escaping @Sendable () async throws -> T) async throws -> T {
    try await withThrowingTaskGroup(of: T.self) { group in
        group.addTask { try await op() }
        group.addTask {
            try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            throw RemoteFailure.unreachable
        }
        let result = try await group.next()!
        group.cancelAll()
        return result
    }
}
