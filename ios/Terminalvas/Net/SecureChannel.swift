import CryptoKit
import Foundation

// The phone's side of the secure channel (remote/PROTOCOL.md): X25519 handshake, HKDF-SHA256, AES-256-GCM
// frames with counter nonces. Byte for byte what src/main/remote/crypto.ts does on the Mac.

enum SecureChannel {
    static let protocolName = "terminalvas/1"

    struct Keys {
        let toMac: SymmetricKey
        let toPhone: SymmetricKey
    }

    static func deriveKeys(
        phoneStatic: Curve25519.KeyAgreement.PrivateKey,
        phoneEphemeral: Curve25519.KeyAgreement.PrivateKey,
        macStatic: Curve25519.KeyAgreement.PublicKey,
        macEphemeral: Curve25519.KeyAgreement.PublicKey
    ) throws -> Keys {
        let ee = try phoneEphemeral.sharedSecretFromKeyAgreement(with: macEphemeral)
        let es = try phoneEphemeral.sharedSecretFromKeyAgreement(with: macStatic)
        let se = try phoneStatic.sharedSecretFromKeyAgreement(with: macEphemeral)
        var ikm = Data()
        for secret in [ee, es, se] { secret.withUnsafeBytes { ikm.append(contentsOf: $0) } }

        var transcript = Data(protocolName.utf8)
        transcript.append(phoneEphemeral.publicKey.rawRepresentation)
        transcript.append(phoneStatic.publicKey.rawRepresentation)
        transcript.append(macEphemeral.rawRepresentation)
        transcript.append(macStatic.rawRepresentation)
        let salt = Data(SHA256.hash(data: transcript))

        let okm = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: ikm),
            salt: salt,
            info: Data("\(protocolName) keys".utf8),
            outputByteCount: 64
        )
        let bytes = okm.withUnsafeBytes { Data($0) }
        return Keys(toMac: SymmetricKey(data: bytes.prefix(32)), toPhone: SymmetricKey(data: bytes.suffix(32)))
    }
}

/// One direction of the channel. Frames must be opened in the order they were sealed.
final class FrameCipher {
    private let key: SymmetricKey
    private var counter: UInt64 = 0

    init(key: SymmetricKey) {
        self.key = key
    }

    private func nextNonce() throws -> AES.GCM.Nonce {
        var data = Data(count: 4)
        withUnsafeBytes(of: counter.bigEndian) { data.append(contentsOf: $0) }
        counter += 1
        return try AES.GCM.Nonce(data: data)
    }

    func seal(_ plain: Data) throws -> Data {
        let box = try AES.GCM.seal(plain, using: key, nonce: nextNonce())
        return box.ciphertext + box.tag
    }

    func open(_ frame: Data) throws -> Data {
        guard frame.count >= 16 else { throw RemoteFailure.protocolError("Short frame") }
        let box = try AES.GCM.SealedBox(nonce: nextNonce(), ciphertext: frame.dropLast(16), tag: frame.suffix(16))
        return try AES.GCM.open(box, using: key)
    }
}

enum RemoteFailure: LocalizedError {
    case protocolError(String)
    case denied(String)
    case server(String)
    case unreachable
    case closed

    var errorDescription: String? {
        switch self {
        case .protocolError(let m): return "Connection error: \(m)"
        case .denied(let m): return m
        case .server(let m): return m
        case .unreachable: return "Can't reach the Mac. Is Terminalvas open, with remote access on, and is the phone on the same network?"
        case .closed: return "The connection to the Mac was closed."
        }
    }
}
