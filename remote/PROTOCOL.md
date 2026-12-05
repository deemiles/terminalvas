# Terminalvas remote protocol, v1

How a paired phone controls Terminalvas. The Mac side is `src/main/remote/`, a reference client in Node is
`e2e/remote-client.mjs`, and `e2e/remote.e2e.mjs` checks the whole flow against the built app.

## Transport

- WebSocket at `ws://<mac>:<port>/v1` on the local network. The port defaults to 47823; the Mac advertises itself
  over Bonjour as `_terminalvas._tcp` with TXT `id=<mac id>`.
- Later, the same frames go through a relay (`wss://…`) for phones away from home. The relay only forwards
  sealed frames and never holds a key.
- Plain `ws://` is fine: everything after the handshake is end-to-end encrypted and authenticated (below).

## Pairing

On the Mac, the phone icon in the top bar → **Pair an iPhone** shows a QR code, valid five minutes, usable once:

```
terminalvas://pair?d=<base64url(JSON)>
{ "v": 1, "id": "<mac id>", "n": "<computer name>", "k": "<base64 Mac X25519 public key>",
  "t": "<base64 16-byte pairing token>", "h": ["192.168.1.20", …], "p": 47823 }
```

The phone keeps `id`, `n`, `k`, and its own X25519 key pair (in the Keychain), then connects and sends
`{ "t": "pair", "token": t, "name": "<device name>" }` as its first sealed message. From then on it sends
`{ "t": "auth" }` instead. Unpairing on the Mac drops the phone's key: its connection closes with 4003 and it can't
come back without a new QR code.

## Handshake

Keys are X25519. `E` is a fresh ephemeral key per connection, `S` a long-term (static) key.

1. Phone → Mac, text frame: `{ "t": "hello", "v": 1, "e": b64(E_phone), "s": b64(S_phone) }`
2. Mac → phone, text frame: `{ "t": "hello", "v": 1, "e": b64(E_mac) }`
3. Both compute
   ```
   ee = X25519(E_phone, E_mac)       forward secrecy
   es = X25519(E_phone, S_mac)       only the real Mac can compute it
   se = X25519(S_phone, E_mac)       only the paired phone can compute it
   salt = SHA-256("terminalvas/1" ‖ E_phone ‖ S_phone ‖ E_mac ‖ S_mac)      (raw 32-byte keys)
   okm  = HKDF-SHA256(ikm = ee ‖ es ‖ se, salt, info = "terminalvas/1 keys", 64 bytes)
   toMac = okm[0..32], toPhone = okm[32..64]
   ```
4. Every later frame is binary and sealed: `AES-256-GCM(key, nonce, plaintext)` → `ciphertext ‖ 16-byte tag`, no
   associated data. `nonce` = 4 zero bytes ‖ 64-bit big-endian counter, starting at 0, separately per direction.
   A frame that fails to open (forged, reordered, replayed) closes the connection with 4002.
5. Phone's first sealed message: `pair` or `auth` (above). The Mac answers `{ "t": "welcome", "mac": {…},
   "device": { "id", "name" } }` or `{ "t": "denied", "reason" }` and closes with 4003.

A phone talking to something without the Mac's private key can't open the Mac's frames, so it can't be fooled into
talking to an impostor. A connection that hasn't finished the handshake within 10 s is closed with 4001.

In CryptoKit: `Curve25519.KeyAgreement`, `HKDF<SHA256>.deriveKey`, `AES.GCM.seal(… nonce: AES.GCM.Nonce(data:))`
(take `ciphertext + tag`).

## Messages (inside sealed frames, JSON)

- Request: `{ "id": <int>, "m": "<method>", "p": { … } }`
- Answer: `{ "id": <int>, "r": <result> }` or `{ "id": <int>, "e": "<message to show>" }`
- Event: `{ "ev": "<name>", "d": <data> }`

### Methods

Types are in `src/shared/remote.ts`.

| Method | Params | Result |
| --- | --- | --- |
| `board.get` | – | `RemoteBoard`: workspaces → groups and terminals, each terminal with status, Claude's mood, what it asks |
| `term.open` | `id` | `{ replay, end, cols, rows, exited }`: the last ~256 KB of output; `out` events follow |
| `term.close` | `id` | stop following its output |
| `term.input` | `id, data` | typed as is: `\r` is Enter, `\x03` Ctrl+C, `\x1b` Esc, `\x1b[A` ↑ … |
| `term.create` | `preset` (`shell`/`claude`/`codex`/`gemini`), `workspaceId?`, `groupId?`, `cwd?`, `command?` | `{ id }` |
| `term.kill` | `id` | closes it, process and all (ask on the phone first) |
| `term.resume` | `id` | continues its Claude conversation |
| `claude.answer` | `id, answer: { kind: allow \| deny } \| { kind: reply, text }` | answers Claude's prompt |
| `awake.get` / `awake.set` | `on` | whether the Mac is kept awake |
| `limits.get` | – | Claude 5-hour and weekly limits, or null |
| `git.status` | `dir` | branch, upstream, ahead/behind, changed files; null outside a repository |
| `git.run` | `dir, action: commit {message} \| push \| pull` | `{ ok, output }` |
| `fs.dirs` | `path?` (home by default) | `{ path, dirs }`: folders in it, for choosing where to open a terminal |
| `task.plan` | `text, cwd` | `{ taskId, plan }`: the agents Claude picks |
| `task.start` | `taskId, text, cwd, plan, dropped` | `{ groupId }`: the agents go on the board and start |

### Events

| Event | Data |
| --- | --- |
| `board` | the whole `RemoteBoard`, whenever anything on it changes |
| `out` | `{ id, data, end }`: output of a terminal the phone opened; `end` is the stream offset after it |
| `exit` | `{ id, code }` |
| `awake` | whether the Mac is kept awake |
| `limits` | new Claude limits |

## Close codes

4001 handshake timeout · 4002 protocol error or bad frame · 4003 not paired / unpaired / bad pairing token
