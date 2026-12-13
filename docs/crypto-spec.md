# Crypto spec (v2)

This document is a contract. Changing it after real users exist is a breaking change.

Status: **v2 target**, adopted 2026-12-09. `packages/crypto` still implements v1
([`archive/crypto-spec-v1.md`](archive/crypto-spec-v1.md)) until ROADMAP Phase 1b replaces it. Exact
byte encodings marked _(1b)_ are fixed in Phase 1b, together with `vectors-v2.json`, and then frozen.
Context and rationale: [`architecture.md`](architecture.md).

## Primitives

| Purpose                                   | Algorithm                                                                           |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| User identity signatures (UMK)            | Ed25519                                                                             |
| Device signatures, DPoP proofs (DSK)      | ECDSA P-256 / SHA-256 (ES256) — the curve Secure Enclave and StrongBox support      |
| User key agreement (UEK), device link     | X25519                                                                              |
| Sealing a key to a user (D6)              | HPKE RFC 9180 base mode: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305 |
| Records, files, ephemeral events, pickles | XChaCha20-Poly1305, fresh random 24-byte nonce on every encryption                  |
| Key derivation                            | HKDF-SHA256 with a distinct `info` label per use (`moneta:<purpose>:v2`)            |
| Escrow PIN / passphrase stretching        | Argon2id, native (mobile) or WASM (web) backend; parameters _(1b)_                  |
| Password login (never key derivation)     | OPAQUE, RFC 9807 (`@serenity-kit/opaque`, wrapped in `packages/crypto`)             |
| Recovery key                              | BIP39, 12 words (128 bits of entropy)                                               |
| Hash                                      | SHA-256                                                                             |

All of them are called only through `packages/crypto` (INVARIANT #2). Platform key stores
(`packages/keystore-*`) may call platform crypto APIs only to implement `DeviceKeyStore`.

Every multi-field input to a MAC, signature or AAD is **length-prefixed** (each field as a 4-byte
big-endian length followed by its bytes), so no two different tuples share an encoding.

## Key hierarchy

```
UMK  User Master Key       Ed25519, software   signs device certs, handle claims, other users' UMKs
UEK  User Encryption Key   X25519, software    receives space keys (HPKE)
DSK  Device Signing Key    P-256, HARDWARE     DPoP proofs + record signatures; never exportable
HWK  Device wrap key       HARDWARE            wraps UMK/UEK/local-DB key/pickle key at rest
EK_e Space epoch key       32 random bytes     records of epoch e readable by all current members
HK_e History key           32 random bytes     hidden edits for full-history members only (D18)
```

- `UMK` and `UEK` are per user and shared by all the user's devices (through device link or the
  recovery key). Sealing space keys to the user, not to each device, means a new device can read
  everything as soon as it has the user keys.
- `DSK` and `HWK` are per device and live in the secure chip where one exists.
- Splitting UMK into separate master / self-signing / user-signing keys is possible later; not needed
  for v1.

### Device certificate

```
device_cert = { user_id, server_name, device_id, dsk_pub, security_level, created_at }
cert_sig    = UMK.sign("moneta:device-cert:v2" || lp(device_cert))
```

`security_level` ∈ `strongbox` · `secure-enclave` · `tee` · `os-keychain` · `software`, shown to the
user in the device list. A record, ephemeral event sender or DPoP key without a valid cert chaining
to the author's UMK is rejected by clients.

### Device revocation

_Proposed 2026-12-13, pending review._ Revocation must be cryptographic, not only a server-side
`jkt` block: a malicious server could keep serving a revoked device's certificate and records.

```
device_revocation = { user_id, server_name, device_id, reason: retired | compromised,
                      revoked_at, cutoffs: [{ space_id, dev_seq }] }
revocation_sig    = UMK.sign("moneta:device-revoke:v2" || lp(device_revocation))
```

- Written to the user's `personal` space and published in the key directory next to the device
  certs. Clients that see it stop accepting the device: a record from it is valid only if its
  `devSeq` (see [Integrity against a withholding server](#integrity-against-a-withholding-server))
  is at or below the cutoff for that space, as the revoking device saw it. `revoked_at` is
  informational only — never trusted for ordering.
- Contacts and co-members learn revocations when they fetch the user's keys; a key directory
  response without a revocation that a client already holds is a server fault (blocking warning).
- **`retired`** (device sold, wiped, replaced): the above is enough. The device never held keys in
  exportable form beyond `UMK`/`UEK` wrapped by its own `HWK`.
- **`compromised`** (lost or stolen unlocked, malware suspected): `UMK` and `UEK` are shared by every
  device, so the thief may hold them. The user's client:
  1. generates `UMK'` and `UEK'`; signs `umk_rotation = UMK.sign("moneta:umk-rotate:v2" ||
lp(user_id, server_name, UMK'_pub))` and `UMK'.sign(same)` (both directions);
  2. re-signs device certs for the remaining devices with `UMK'`, publishes `UEK'` signed by `UMK'`;
  3. generates a new recovery key (shown and confirmed again), rewrites `backup_blob` and the escrow;
  4. for every space where the user is admin, starts a new epoch sealed to the members' current
     UEKs (including `UEK'`); for other spaces, co-members' clients that see the rotation start a new
     epoch when they next write a membership-affecting record, or immediately if they are admins.
- Contacts that pinned `UMK` see the rotation. Because the thief could also sign a rotation, two
  conflicting rotations, or a rotation the contact cannot chain to a verified `UMK`, is a blocking
  warning that asks for re-verification (SAS / QR). A single, consistently signed rotation is shown
  as a non-blocking "keys changed" notice.
- Open _(1b)_: whether a single rotation from a verified contact can stay non-blocking, or must
  always require re-verification; and the exact encoding.

### Cross-signing other users

Verifying a contact (SAS or QR, below) produces `UMK_A.sign("moneta:cross-sign:v2" || lp(user_id_B,
server_name_B, UMK_B_pub))`, stored in A's personal space. Clients **never seal a space key to a UEK
that is not signed by a UMK they know** (pinned or verified).

### Short authentication string (SAS)

Two users (or two devices of one user) run an ephemeral X25519 exchange over the to-device inbox,
commit to their keys first, then derive a SAS with HKDF over both ephemeral keys and both UMKs. The
SAS is shown as 7 emoji or 3 × 4 digits; a match marks the other UMK verified. QR verification
carries the UMK fingerprint and a one-time secret instead. Encoding _(1b)_.

## Password

The password is used **only** to log in, through OPAQUE. It never derives, wraps or unlocks any
encryption key. OPAQUE's `export_key` is not used. Losing the password is a reset, not data loss.

SSO accounts have no password at all. Both work only because keys never came from a password.

## Recovery

A new device gets `{UMK, UEK}` in exactly one of three ways.

### Device link (preferred)

1. The new device shows a QR: `{ server_name, user_id?, eph_pub_new, secret (16 bytes) }`.
2. A logged-in device scans it, runs X25519 with `eph_pub_new`, and derives the channel key with
   HKDF over the shared secret and the QR `secret` (the QR authenticates the channel).
3. Over that channel the old device sends `{UMK, UEK}` and receives the new device's `dsk_pub`,
   which it signs into a device certificate.

The server only relays opaque messages through the `keys` role's to-device inbox.

### Recovery key

```
recovery_key  = BIP39, 12 words (128 bits)
backup_key    = HKDF(recovery_key, "moneta:backup:v2")
backup_blob   = XChaCha20-Poly1305(backup_key, nonce, lp(UMK, UEK), AAD = lp(user_id, server_name))
```

`backup_blob` is stored by the server. Epoch keys need no backup: they are sealed to the UEK inside
keyring records. HKDF suffices because the recovery key is not guessable. Losing every device
**and** the recovery key (and the escrow) is data loss.

### Recovery-key escrow (on by default)

At registration the recovery key is shown, confirmed by retyping two random words, and escrowed.
The user sets an escrow PIN (≥ 6 digits) or passphrase. The escrowed copy goes only into
end-to-end encrypted platform stores:

| Platform | Store                                                                                | Condition                                                           |
| -------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| iOS      | CloudKit **private** database, field written through `encryptedValues` (never plain) | Keys live in the user's iCloud Keychain; Apple cannot read them     |
| Android  | Block Store with `shouldBackupToCloud`                                               | Only if `isEndToEndEncryptionAvailable()` (Android 9+, screen lock) |
| Web      | none — download / print                                                              |                                                                     |

A PIN alone is weak (10⁶ guesses offline is cheap even with Argon2id), so it is combined with a
secret the server releases only after a rate-limited PIN check:

```
pepper      = 32 random bytes, stored by the Moneta server per user (keys role)
escrow_key  = HKDF( Argon2id(PIN, salt_e) || pepper, "moneta:escrow:v2" )
escrow_blob = XChaCha20-Poly1305(escrow_key, nonce, recovery_key, AAD = lp(user_id, server_name))
cloud record key = "<user_id>:<server_name>"
```

- The server checks the PIN with a **second OPAQUE registration** (PIN as password), so it never sees
  the PIN. On success it returns `pepper` inside the OPAQUE session. After **10** wrong attempts it
  deletes `pepper`: escrow is dead, the paper key still works.
- Only the cloud blob **and** the server's `pepper` together allow brute-forcing the PIN — never the
  iCloud/Google account alone, never the server alone.
- **The server can learn a weak PIN.** It holds the PIN's OPAQUE registration record, so it can run
  the OPAQUE login against itself offline; the 10-attempt lockout does not bind the server. A 6-digit
  PIN falls in at most 10⁶ tries. The server still lacks the cloud blob, so the recovery key stays
  safe, but a PIN reused elsewhere (phone unlock, bank card) leaks. _Proposed 2026-12-13, pending
  review:_ the OPAQUE key-stretching function for the escrow PIN uses Argon2id with the same
  parameters as `salt_e`; the PIN screen defaults to a passphrase, allows digits only at ≥ 8, and
  says "do not reuse your phone or card PIN".
- Restore: log in (email/SSO) → enter PIN → `pepper` → decrypt `escrow_blob` → decrypt `backup_blob`.
- Changing the PIN rotates `pepper` and rewrites the escrow blob. The user may turn escrow off.
- Each server, self-hosted included, holds its own users' `pepper`.

## Records

Every piece of space data — transactions, categories, budgets, messages, membership, keyring,
snapshots — is a record.

```
inner      = { payload, version, deleted, authorDeviceId }     // version: per-record counter
AAD        = lp(space_id, record_id, epoch, schema_version, author_device_id)
plaintext  = pad(JSON(inner), 256)
ciphertext = XChaCha20-Poly1305(K, nonce, plaintext, AAD)       // K = EK_epoch or HK_epoch
signature  = DSK.sign("moneta:record:v2" || AAD || nonce || SHA-256(ciphertext))
```

- `record_id` is a client-generated UUIDv7 (INVARIANT #7). `schema_version` is in the AAD and also a
  plaintext column (INVARIANT #5).
- Padding to a multiple of 256 bytes hides payload length.
- Clients verify, in order: signature → device cert → author's UMK (pinned or verified) → author is
  a member with write rights at that epoch → AEAD with AAD. Any failure is a clear error, never a
  silent `null`.
- Clients keep the highest `version` per record and reject a lower one (no silent rollback). This
  covers only records already seen — see [below](#integrity-against-a-withholding-server).
- **Deletion** is an encrypted, signed update with `deleted: true`. The server's `deleted_at` is only
  a purge hint; clients never trust it.
- An update is always encrypted with a key of the **current** epoch, so a revoked member cannot read
  edits to old records. Whether `EK` or `HK` is used follows [D18](spaces.md#history-visibility).
- Open _(1b)_: how a reader learns a record's key class (`EK` or `HK`): a plaintext `key_class` in the
  AAD (lets the server tell hidden edits apart) or trial decryption (needs a signed hint so a
  from-join member can tell "not for me" from tampering).

### Integrity against a withholding server

_Proposed 2026-12-13, pending review; must be settled before `vectors-v2.json`._

The rollback guard above protects only records a client has already seen. Without more, a server
can: serve a fresh or restored device an older version of a record; drop a record entirely; and —
worst — hide an `epoch` or `membership remove` record from some members, so they keep writing under
the old epoch, which the revoked member can still read. That is a confidentiality failure, not just
availability. The proposal:

1. **`version` and `dev_seq` become plaintext, signed fields** (envelope columns, both in the AAD).
   `dev_seq` counts every record a device writes in a space (1, 2, 3, …, any record, any version).
   Neither leaks anything new: the server already sees every write per `author_device_id` and every
   replacement of a `record_id`.
2. **Superseded versions leave a stub.** When a new version replaces a row, the server keeps
   `(space_id, record_id, version, author_device_id, dev_seq, epoch, schema_version, nonce,
SHA-256(ciphertext), signature)` — about 200 bytes, no ciphertext. A stub verifies with the same
   signature as the full record. Stubs are purged with tombstones (90 days).
3. **Accounting rules for readers:**
   - every `(author_device_id, dev_seq)` from 1 to the highest seen must be present as a record or a
     stub (or fall before the purge horizon);
   - a `version` _n_ > 1 is valid only if some version _n − 1_ of the same record is present. This
     also stops a member from writing `version = 2^53` to freeze a record: they would have to push
     every intermediate stub;
   - `version` ≤ 2³¹ − 1.
4. **Inside `inner`**, every record carries `seen: { deviceId: highest dev_seq held }` for the space
   (capped to the 64 most recently active devices) and `keyringHead` (record id + version of the
   newest keyring record the author has applied). A held record that references something the
   reader lacks marks the space **incomplete**: the client re-pulls; if it is still missing after a
   full resync, it shows "the server is withholding data" and treats balances as unconfirmed.
5. **Writers**: never write under an epoch older than the newest one seen, and never write while a
   held record references a `keyringHead` the client lacks.
6. **Checkpoints** close the tail gap (the newest writes, which no later record references yet): a
   client writes a small `checkpoint` record (`seen` + `keyringHead` only) right after applying a
   keyring change and at most once a day per space it opened.

Residual risk, accepted for v1: a server that isolates a member completely (that member never
receives any record written after the revocation) can keep them writing under the old epoch until
they next receive one. Open _(1b)_: the purge-horizon rule for stubs (a compaction checkpoint signed
by an admin?), and the `seen` cap.

### Envelope — exactly this much is visible to the server

```sql
create table records (
  space_id         uuid     not null,     -- shard key
  record_id        uuid     not null,     -- uuidv7, generated by the client
  seq              bigint   not null,     -- per space, assigned by the server
  epoch            integer  not null,
  schema_version   smallint not null,
  author_device_id text     not null,
  nonce            bytea    not null,
  ciphertext       bytea    not null,
  signature        bytea    not null,
  updated_at       timestamptz not null,  -- server write time
  deleted_at       timestamptz,           -- purge hint only
  primary key (space_id, record_id)
);
create unique index records_space_seq on records (space_id, seq);
```

This is the Postgres adapter's form; other adapters store the same fields (see
[`server.md`](server.md#storage-ports)). **Banned columns**: `amount`, `currency`, `occurred_at`,
`category_id`, `type`, `note`, `merchant`, `balance`, `body`, `sender_name`, or anything from which
financial information or message content can be inferred (INVARIANT #1).

_Pending review:_ the [withholding proposal](#integrity-against-a-withholding-server) would add
`version integer` and `dev_seq bigint` to this table (both in the AAD) and a `record_stubs` table.
Neither is adopted until the proposal is accepted.

## Keyring and epochs

Membership and keys are records in the space itself, signed by an admin's device. The server's
`space_members` table is only an access-control index; clients rebuild the member list from the
records.

| Record kind  | Content                                                                     |
| ------------ | --------------------------------------------------------------------------- |
| `membership` | `{ userId, serverName, action: add \| remove \| role, role, historyFrom? }` |
| `epoch`      | `{ epoch, sealed: [{ userId, keyClass: EK \| HK, hpke_enc, hpke_ct }] }`    |
| `key_share`  | Older `EK`/`HK` sealed to a member who is upgraded to `all` history         |

```
sealed_key = HPKE.Seal(pk = UEK_pub(recipient),
                       info = lp("moneta:space-key:v2", space_id, epoch, key_class, recipient user_id),
                       pt = key)
```

- Keyring records are signed like any record. The `sealed` entries of an `epoch` record are HPKE
  ciphertexts already, so a joiner can read the record that admits them without any earlier key;
  `membership` records are encrypted under the `EK` of the epoch they start. Encoding _(1b)_.
- **Revoke = new epoch** for future writes: new `EK`/`HK` sealed to the remaining members. Old records
  keep their epoch; remaining members keep old keys. Cost O(members), not O(records), and no large
  transaction. Re-encrypting history is optional and lazy.
- A new member receives the epoch keys their history setting allows ([D18](spaces.md#history-visibility)).
- Chat spaces also rotate periodically (e.g. weekly) to bound the damage of one leaked epoch key.
- A linked chat space (a wallet's chat) receives the same membership change in the same client
  operation.
- The keyring is an abstraction: a chat space may later take its epoch keys from an MLS group
  (RFC 9420 exporter) without changing records or sync.

## Files

```
fileKey        = 32 random bytes
encFile        = XChaCha20-Poly1305(fileKey, nonce, fileBytes)     → object storage
wrappedFileKey = XChaCha20-Poly1305(K, nonce, fileKey, AAD = lp(space_id, record_id, epoch))
```

`K` is the key (epoch and class) of the record that references the file; `wrappedFileKey` lives in
that record's payload. A new epoch re-wraps only file keys of records that are updated, not files.

## Ephemeral events

Typing and composing indicators ([D22](spaces.md#presence-typing-and-composing)):

```
AAD        = lp("moneta:ephemeral:v2", space_id, epoch, from_device_id)
ciphertext = XChaCha20-Poly1305(K, nonce, JSON(event), AAD)        // K = EK or HK, current epoch
```

`from_device_id` is stamped by the server from the authenticated socket; a receiver that gets a
different stamp fails the AEAD. Ephemeral events are not signed (cost versus value for an indicator
that lives seconds).

## Handle claims and pinning

```
handle_claim = UMK.sign("moneta:handle:v2" || lp(user_id, username, server_name, issued_at))
```

A server that maps `@johndoe` to another account must present another UMK. Contacts pin
`(user_id, server_name, UMK_pub)` on first use; a changed UMK for a pinned `user_id` is a blocking
warning. Changing a username does not touch pins. Rules: [`identity-and-auth.md`](identity-and-auth.md#identity).

## SSO nonce binding

```
nonce = SHA-256( lp(server_name, dpop_jkt, random_32) )
```

The client sends `random_32` with the ID token; the server recomputes the nonce from its own
`server_name` and the request's DPoP key thumbprint. Flow: [`identity-and-auth.md`](identity-and-auth.md#sso).

## Device key store

`packages/crypto` defines the interface; platform packages implement it.

```ts
interface DeviceKeyStore {
  generateSigningKey(): Promise<PublicKeyJwk>; // DSK, P-256, non-exportable
  sign(data: Uint8Array): Promise<Uint8Array>; // ES256
  publicKey(): Promise<PublicKeyJwk>;
  wrap(plain: Uint8Array): Promise<Uint8Array>; // HWK
  unwrap(wrapped: Uint8Array): Promise<Uint8Array>;
  securityLevel(): SecurityLevel;
}
```

| Package            | Implementation                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keystore-expo`    | iOS Secure Enclave (`kSecAttrTokenIDSecureEnclave`); Android StrongBox when present, else TEE Keystore                                                      |
| `keystore-web`     | WebCrypto non-extractable P-256 + AES-GCM wrap key in IndexedDB — `software`                                                                                |
| `keystore-desktop` | Pickle key in the OS keychain (macOS Keychain, Windows DPAPI / Credential Manager, libsecret); Secure Enclave signing on Apple-silicon Macs where available |
| in-memory (tests)  | Software implementation inside `packages/crypto`, test-only                                                                                                 |

## Keys at rest on the client

- **Mobile**: `UMK`, `UEK`, epoch keys and the SQLCipher DB key are wrapped by `HWK`; optional
  biometric unlock.
- **Web / desktop — pickled store**:

  ```
  pickle_key = 32 random bytes
  pickle     = XChaCha20-Poly1305(pickle_key, nonce, lp(UMK, UEK, epoch keys…), AAD = lp(user_id, device_id))
  ```

  Web: `pickle_key` is wrapped by a non-extractable WebCrypto AES-GCM key in IndexedDB, so no key is
  ever readable as raw bytes from storage. Desktop: `pickle_key` lives in the OS keychain. The web
  client never persists decrypted data (see [`sync-protocol.md`](sync-protocol.md#client-storage)).

## Test vectors

- `packages/crypto/test/vectors.json` (v1) stays **immutable** while the v1 code exists. Phase 1b
  retires it together with the v1 code — no user data exists.
- `packages/crypto/test/vectors-v2.json` is created in Phase 1b and is **immutable from the end of
  Phase 1b**. A failing vector means a breaking change for existing user data — stop and report.

## Review

At the end of Phase 1b this document goes to an external **design** review; the crypto code gets a
third-party audit in Phase 10.
