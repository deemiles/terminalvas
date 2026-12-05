import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject
} from 'node:crypto'

// The secure channel between Terminalvas and a phone (remote/PROTOCOL.md): X25519 keys, a handshake in which
// each side proves it holds its long-term key, and AES-256-GCM frames with counter nonces. iOS has every
// piece in CryptoKit (Curve25519.KeyAgreement, HKDF<SHA256>, AES.GCM). Not ChaCha20-Poly1305: Electron's
// BoringSSL doesn't offer it through createCipheriv.

export const PROTOCOL = 'terminalvas/1'
const TAG_BYTES = 16

export interface KeyPair {
  privateKey: KeyObject
  /** Raw 32-byte public key. */
  publicRaw: Buffer
}

const b64url = (b: Buffer): string => b.toString('base64url')

export function publicKeyFromRaw(raw: Buffer): KeyObject {
  if (raw.length !== 32) throw new Error('Bad public key')
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64url(raw) }, format: 'jwk' })
}

function rawPublic(key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' }) as { x: string }
  return Buffer.from(jwk.x, 'base64url')
}

export function generateKeyPair(): KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  return { privateKey, publicRaw: rawPublic(publicKey) }
}

/** The 32 private key bytes, for storage. */
export function exportPrivate(kp: KeyPair): Buffer {
  return Buffer.from((kp.privateKey.export({ format: 'jwk' }) as { d: string }).d, 'base64url')
}

// PKCS#8 wrapping of a raw X25519 private key: Node imports it from there without the public half.
const PKCS8_X25519_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex')

export function importPrivate(raw: Buffer): KeyPair {
  if (raw.length !== 32) throw new Error('Bad private key')
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_X25519_PREFIX, raw]), format: 'der', type: 'pkcs8' })
  return { privateKey, publicRaw: rawPublic(createPublicKey(privateKey)) }
}

const dh = (priv: KeyObject, pubRaw: Buffer): Buffer => diffieHellman({ privateKey: priv, publicKey: publicKeyFromRaw(pubRaw) })

export interface HandshakeKeys {
  /** Phone → Mac. */
  toMac: Buffer
  /** Mac → phone. */
  toPhone: Buffer
}

/**
 * Both sides compute the same keys from three DH results: ephemeral–ephemeral (forward secrecy), phone's
 * ephemeral with the Mac's static key (only the real Mac can compute it) and the phone's static key with the
 * Mac's ephemeral (only the paired phone can compute it).
 */
export function deriveKeys(ee: Buffer, es: Buffer, se: Buffer, transcript: Buffer[]): HandshakeKeys {
  const salt = createHash('sha256').update(PROTOCOL).update(Buffer.concat(transcript)).digest()
  const okm = Buffer.from(hkdfSync('sha256', Buffer.concat([ee, es, se]), salt, `${PROTOCOL} keys`, 64))
  return { toMac: okm.subarray(0, 32), toPhone: okm.subarray(32, 64) }
}

/** The Mac's side: from the phone's hello (its ephemeral and static keys) to session keys and the Mac's ephemeral. */
export function macHandshake(macStatic: KeyPair, phoneEphemeral: Buffer, phoneStatic: Buffer): { keys: HandshakeKeys; ephemeral: Buffer } {
  const eph = generateKeyPair()
  const ee = dh(eph.privateKey, phoneEphemeral)
  const es = dh(macStatic.privateKey, phoneEphemeral)
  const se = dh(eph.privateKey, phoneStatic)
  const keys = deriveKeys(ee, es, se, [phoneEphemeral, phoneStatic, eph.publicRaw, macStatic.publicRaw])
  return { keys, ephemeral: eph.publicRaw }
}

/** The phone's side, for the reference client and tests. */
export function phoneHandshake(phoneStatic: KeyPair, phoneEphemeral: KeyPair, macStatic: Buffer, macEphemeral: Buffer): HandshakeKeys {
  const ee = dh(phoneEphemeral.privateKey, macEphemeral)
  const es = dh(phoneEphemeral.privateKey, macStatic)
  const se = dh(phoneStatic.privateKey, macEphemeral)
  return deriveKeys(ee, es, se, [phoneEphemeral.publicRaw, phoneStatic.publicRaw, macEphemeral, macStatic])
}

/** One direction of the channel: AES-256-GCM, nonce = 4 zero bytes + 64-bit big-endian frame counter. */
export class Cipher {
  private counter = 0n
  private key: Buffer

  constructor(key: Buffer) {
    this.key = key
  }

  private nonce(): Buffer {
    const n = Buffer.alloc(12)
    n.writeBigUInt64BE(this.counter++, 4)
    return n
  }

  seal(plain: Buffer): Buffer {
    const c = createCipheriv('aes-256-gcm', this.key, this.nonce(), { authTagLength: TAG_BYTES })
    return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()])
  }

  /** Throws on a forged, reordered or replayed frame. */
  open(frame: Buffer): Buffer {
    if (frame.length < TAG_BYTES) throw new Error('Short frame')
    const d = createDecipheriv('aes-256-gcm', this.key, this.nonce(), { authTagLength: TAG_BYTES })
    d.setAuthTag(frame.subarray(frame.length - TAG_BYTES))
    return Buffer.concat([d.update(frame.subarray(0, frame.length - TAG_BYTES)), d.final()])
  }
}
