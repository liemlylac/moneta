# Crypto spec (v2)

This document is a contract. Changing it after real users exist is a breaking change.

Status: **v2 target**, adopted 2026-12-09. `packages/crypto` still implements v1
([`archive/crypto-spec-v1.md`](archive/crypto-spec-v1.md)) until ROADMAP Phase 1b replaces it. Byte
encodings are in [§ Encodings](#encodings); they freeze with `vectors-v2.json` at the end of Phase 1b.
Context and rationale: [`architecture.md`](architecture.md).

## Primitives

| Purpose                                   | Algorithm                                                                           |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| User identity signatures (UMK)            | Ed25519                                                                             |
| Device signatures, DPoP proofs (DSK)      | ECDSA P-256 / SHA-256 (ES256), raw `r ‖ s` (64 bytes); Secure Enclave and StrongBox |
| User key agreement (UEK), device link     | X25519                                                                              |
| Sealing a key to a user (D6)              | HPKE RFC 9180 base mode: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305 |
| HPKE implementation                       | Composed from `@noble/*` in `packages/crypto`, checked against the RFC 9180 vectors |
| Records, files, ephemeral events, pickles | XChaCha20-Poly1305, fresh random 24-byte nonce on every encryption                  |
| Key derivation                            | HKDF-SHA256 with a distinct `info` label per use (`moneta:<purpose>:v2`)            |
| Escrow password stretching, OPAQUE KSF    | Argon2id `m = 19456 KiB, t = 2, p = 1` (OWASP minimum); native or WASM              |
| Password login (never key derivation)     | OPAQUE, RFC 9807 (`@serenity-kit/opaque`, wrapped in `packages/crypto`)             |
| Recovery key                              | BIP39, 12 words (128 bits of entropy)                                               |
| Hash                                      | SHA-256                                                                             |

All of them are called only through `packages/crypto` (INVARIANT #2). Platform key stores
(`packages/keystore-*`) may call platform crypto APIs only to implement `DeviceKeyStore`.

Every multi-field input to a MAC, signature or AAD is **length-prefixed** (each field as a 4-byte
big-endian length followed by its bytes), so no two different tuples share an encoding. A formula
written `UMK.sign("label" || lp(x))` means `UMK.sign(lp("label", enc(x)))`; field types and `enc()`
are in [§ Encodings](#encodings).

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
to the author's UMK is rejected by clients; the one exception for DPoP at the server is a
[provisional session](identity-and-auth.md#sessions-without-a-device-certificate).

### Device ID

Each device has one DSK. Before signing the certificate, derive its UUIDv8 from the
[encoded fields](#field-types) using [lp](#composition). The first field is the literal
ASCII string shown, the next two are canonical text and the last is the 65-byte uncompressed
SEC1 public key. Prefix each separately with its four-byte big-endian byte length.

```
h = SHA-256(lp("moneta:device-id:v1", server_name, user_id, dsk_pub))
b = h[0..15]                       // first 16 bytes in digest order, indexed from zero
b[6] = (b[6] & 0x0f) | 0x80        // bits 48–51 = 1000 (most significant bit first)
b[8] = (b[8] & 0x3f) | 0x80        // bits 64–65 = 10
```

Render the bytes in order as lowercase hex in groups of 8-4-4-4-12 digits separated by hyphens.
The field layout, AAD and [certificate signature](#device-certificate) stay unchanged. A new DSK
means a new device. A UMK rotation re-signs the same ID for a retained key.

**Admission.** Before storing or using any certificate (including one inside `device_history`),
each client independently recomputes the ID for the expected server and owner and the certified
DSK. Reject a mismatch as `device_id_mismatch`, even with a valid signature. The server applies
the same check before registering or replacing a certificate. Clients never rely on that check.

The 122 remaining digest bits give about 2^122 trials to match a chosen honest device ID.
A birthday collision in about 2^61 trials lets an attacker make two of their own keys share
an ID. Neither key thereby acquires an honest device's ID or signing authority.

### Device revocation

Revocation is cryptographic, not only a server-side `jkt` block: a malicious server could keep serving a revoked device's certificate and records.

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
  1. fetches the key directory and syncs its personal space first, then reconciles both with
     locally held evidence as [below](#after-a-rotation). The user reviews each held revocation
     (device, reason and cutoffs) and explicitly confirms each one to carry forward. Never copy
     one automatically, since the stolen UMK could have signed it. The client then generates `UMK'` and `UEK'`; signs `umk_rotation = { user_id, server_name, old_umk_pub,
new_umk_pub, new_uek_pub }` with **both** `UMK` and `UMK'` (same input, two signatures);
  2. signs the new revocation and re-signs each confirmed revocation with `UMK'`. It signs the
     binding of `UEK'` and reissues certificates as below. It re-signs its own still-verified
     `cross_sign` subjects under `UMK'` for the personal space, preserving the exact contact keys.
     It durably saves the whole signed bundle, protected replacement keys and pending personal
     writes locally before publishing anything. Publish the rotation, UEK binding, certificates
     and revocations as one all-or-nothing directory update. Also write the rotation, revocations
     and cross-signatures to the personal space. Resume interrupted work from the saved bytes;
  3. generates a new recovery key (shown and confirmed again), rewrites `backup_blob` and the escrow;
  4. for every space where the user is admin, starts a new epoch sealed to the members' current
     UEKs (including `UEK'`); in other spaces, an admin's client that sees the rotation starts one
     at once, and other members' clients ask an admin's client to.
- Contacts that pinned `UMK` see the rotation. The thief could also sign one, so:
  - exactly one rotation, signed by the pinned `UMK` and by `UMK'`: a non-blocking "keys changed"
    notice; the contact drops from _verified_ to _pinned_ until re-verified (SAS / QR);
  - two conflicting rotations, or a rotation not signed by the pinned `UMK`: a blocking warning that
    asks for re-verification before anything is sealed to `UEK'`.

#### After a rotation

**Admission.** For each user and server, judge rotations in a directory answer or pull before
its certificates and revocations, regardless of arrival order. Admit new certificates and
revocations only under the current pinned UMK (own UMK for oneself). Once a valid dual-signed
rotation from the pin is held, refuse new evidence of either kind under the replaced key,
even while W1b blocks repinning. Report each rejected revocation to the caller. An already
accepted certificate remains usable for the history it covered, subject to all held limits.
An offline reader cannot tell when a signature was made or detect a wholly hidden rotation.

Persist each admitted revocation with its admitting UMK across repins and restarts. Recheck it
with that key on load (failure means corrupt storage), never use that association to admit new
evidence. For each device take the minimum cutoff per space over all admitted revocations,
counting an absent space as zero. `compromised` dominates `retired`. Thus 5 and 8 in either order
leave records 6–8 rejected. W2 compares the directory's evidence against held device, reason
and limits, ignoring signature and timestamp. An equivalent re-signature or stricter evidence
suffices. Missing or weaker evidence blocks sealing. Retain disputed signed entries in the
directory for this comparison alone, without granting their signer fresh authority.

**Certificate issuance.** Under the [device ID rule](#device-id), re-sign ordinary certificates only
for remaining active devices.
For a disputed revocation keep enforcing the held limits locally, never re-sign the disputed
entry and issue neither kind of certificate for that identity pending confirmation. Retire it
and enrol again with a new DSK and device ID. Fresh readers cannot verify that history until
the user confirms a cutoff.

For each confirmed revoked device issue only a `device_history` certificate. On every rotation
reuse the original verified device fields and bind the strictest confirmed limits and reason
in one embedded revocation. Publish the ordinary signed revocations too. With C and R the
canonical encodings of the unsigned `device_cert` and `device_revocation` objects respectively:

```
device_history = { cert: device_cert, revocation: device_revocation }
history_sig    = UMK'.sign(lp("moneta:device-history:v2", lp(C, R)))
```

**Reading history.** Validate both nested objects and require matching user, server and device
throughout, including the expected author. Verify the single history signature under the
current pin. Use the certified DSK only for historical records and stubs, including offline
[genesis](#genesis) checks, never for DPoP, device activation or ephemeral events. All normal
record checks still apply. Enforce the embedded cutoff even without a separate revocation,
taking the minimum with held limits. Accept through the cutoff inclusive. Above it reject
with `revoked_device` (W3). Without a usable certificate (including a stripped or mismatched
proof), reject with `bad_device_cert` (W3). Never substitute a newly presented old certificate.
A first-time reader cannot detect a withheld later tightening.

### Cross-signing other users

Verifying a contact (SAS or QR, below) produces `UMK_A.sign("moneta:cross-sign:v2" || lp(user_id_B,
server_name_B, UMK_B_pub))`, stored in A's personal space. Clients **never seal a space key to a UEK
that is not signed by a UMK they know** (pinned or verified).

### Short authentication string (SAS)

Two users (or two devices of one user) run an ephemeral X25519 exchange over the to-device inbox,
commit to their keys first, then derive a SAS with HKDF over both ephemeral keys and both UMKs. The
SAS is shown as 7 emoji or 3 × 4 digits; a match marks the other UMK verified. QR verification
carries the UMK and a one-time secret instead. Encoding: [§ SAS and QR](#sas-and-qr).

## Password

The password is used **only** to log in, through OPAQUE. It never derives, wraps or unlocks any
encryption key. OPAQUE's `export_key` is not used. Losing the password is a reset, not data loss.

SSO accounts have no password at all. Both work only because keys never came from a password.

## Recovery

A new device gets `{UMK, UEK}` in exactly one of three ways, and then certifies itself
([identity-and-auth § Sessions without a device certificate](identity-and-auth.md#sessions-without-a-device-certificate)).

### Device link (preferred)

1. The new device shows a QR: `{ server_name, user_id?, eph_pub_new, secret (16 bytes) }`
   ([§ SAS and QR](#sas-and-qr)).
2. A logged-in device scans it, runs X25519 with `eph_pub_new`, and derives the channel key with
   HKDF over the shared secret and the QR `secret` (the QR authenticates the channel).
3. Over that channel the old device sends `{UMK, UEK}` and receives the new device's `dsk_pub`,
   which it signs into a device certificate and sends back; the new device uploads it.

The server only relays opaque messages through the `keys` role's to-device inbox.

### Recovery key

```
recovery_key  = BIP39, 12 words (128 bits)
backup_key    = HKDF(entropy(recovery_key), "moneta:backup:v2")   // the 16 entropy bytes, not the BIP39 seed
backup_blob   = XChaCha20-Poly1305(backup_key, nonce, lp(UMK, UEK),
                                   AAD = lp("moneta:backup-blob:v2", user_id, server_name))
```

`backup_blob` is stored by the server. Epoch keys need no backup: they are sealed to the UEK inside
keyring records. HKDF suffices because the recovery key is not guessable. Losing every device
**and** the recovery key (and the escrow) is data loss.

### Recovery-key escrow (on by default)

At registration the recovery key is shown, confirmed by retyping two random words, and escrowed.
The user sets an **escrow password** of at least 8 characters (any characters; no digit-only PIN).
It is not the login password (INVARIANT #11): the client refuses an escrow password equal to the
login password it was just given, and says "do not reuse a password from elsewhere". The escrowed
copy goes only into end-to-end encrypted platform stores:

| Platform | Store                                                                                | Condition                                                           |
| -------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| iOS      | CloudKit **private** database, field written through `encryptedValues` (never plain) | Keys live in the user's iCloud Keychain; Apple cannot read them     |
| Android  | Block Store with `shouldBackupToCloud`                                               | Only if `isEndToEndEncryptionAvailable()` (Android 9+, screen lock) |
| Web      | none — download / print                                                              |                                                                     |

A short password alone is weak offline, so it is combined with a secret the server releases only
after a rate-limited password check:

```
pepper      = 32 random bytes, drawn and stored by the Moneta server per escrow pair (keys role)
stretched   = Argon2id(NFKC(password), salt_e, m = 19456 KiB, t = 2, p = 1, 32 bytes)
escrow_key  = HKDF( stretched || pepper, "moneta:escrow:v2" )
escrow_blob = XChaCha20-Poly1305(escrow_key, nonce, recovery_key entropy,
                                 AAD = lp("moneta:escrow-blob:v2", user_id, server_name))
cloud record key = "<user_id>:<server_name>", value { v: 2, pair_id, salt_e, escrow_blob }   // pair_id: see below
```

- The server checks the password with a **second OPAQUE registration** (escrow password as the
  OPAQUE password, key stretching Argon2id with the parameters above), so it never sees it. Its
  credential identifier and client identity are `escrow:<user_id>`; the login registration uses
  the client identity `login:<canonical email>` and the credential identifier `user_id`
  ([identity-and-auth § Login](identity-and-auth.md#email--password-opaque)); the server identity is
  `server_name` for both. The two registrations have separate OPRF keys and neither record verifies
  as the other. On success the server returns `pepper` sealed inside the OPAQUE session
  ([below](#pepper-transport)). Attempts are capped at `escrow.max_password_attempts`
  (default 10, [configuration.md § `escrow`](configuration.md#escrow)); once the cap is used up the server
  deletes every `pepper` ([below](#setup-password-change-and-restore)): escrow is dead until a new
  setup, the paper key still works.
- Only the cloud blob **and** the server's `pepper` together allow brute-forcing the password —
  never the iCloud/Google account alone, never the server alone.
- **The server can test guesses offline.** It holds the OPAQUE registration record, so the
  attempt cap does not bind the server itself. A weak escrow password can be learned by the
  server; it still lacks the cloud blob, so the recovery key stays safe, but a password reused
  elsewhere leaks. Hence the 8-character minimum and the reuse warning.
- Restore: log in (email/SSO) → read the cloud value → enter escrow password → escrow check of the
  pair it names → `pepper` → decrypt `escrow_blob` → decrypt `backup_blob`.
- Changing the escrow password rotates `pepper` and `salt_e` and rewrites the escrow blob
  ([below](#setup-password-change-and-restore)). The user may turn escrow off.
- Each server, self-hosted included, holds its own users' `pepper`.

#### Setup, password change and restore

The server draws `pepper`, which leaves it only as `sealed_pepper` ([below](#pepper-transport)). A
pair is one escrow OPAQUE record and its `pepper`, named by a random `pair_id` (uuid) that the server
draws. The server keeps the **active** pair and at most 3 **pending** pairs. Setup and password
change:

1. The client reads the cloud value, if there is one, and registers the new escrow OPAQUE record. The
   setup request carries `keepPairId`, the `pair_id` of that cloud value (absent when there is none).
   The server draws `pair_id` and `pepper` and keeps the new pair as pending. A setup beyond 3 pending
   pairs drops the oldest pending pair that is not `keepPairId`.
2. The client runs one escrow check against that pair and opens `sealed_pepper`.
3. It builds the cloud value, with that `pair_id`, and stores it.
4. It confirms, naming the pair. That pair becomes active and every pair created before it is
   deleted; a pending pair created later stays. The server refuses to confirm a pair it no longer
   holds, and the client runs the setup again.

- A pending pair does not expire.
- **An attempt is charged when it starts.** The server atomically adds 1 to the account's one counter
  before it answers a check start. A check start that finds the counter at or
  above `escrow.max_password_attempts` is refused and not charged; the server deletes every `pepper` and
  sets the counter to `escrow.max_password_attempts − 1`. An abandoned
  exchange stays charged. A check is finished once the server has verified its last message. A finished check of the active pair, or a confirm, resets the counter to 0;
  a finished check of a pending pair only takes back its own charge. Registering a pair resets nothing.
- When the attempt that reaches the cap is wrong or abandoned, the server deletes every `pepper` at
  the latest at the next check start, and answers no further check in between.
- A lockout does not end escrow for good: a certified device may then start a new setup. Its check is
  charged (reaching the cap) and answered, the finished check of the pending pair takes the charge
  back, and the confirm resets the counter to 0. One wrong or abandoned attempt before that brings
  the next check start back to the refusal. A setup whose own check is the start that finds the
  counter at the cap is refused like any other, and the client runs it again.
- A restore reads the cloud value first and checks **only** the pair it names, so a correct password
  never costs a wrong attempt. When the server does not hold that pair, the client says so and offers
  the recovery key. When the pair is pending, the client confirms it, after it has uploaded its device
  certificate. A crash before the confirm leaves the pending pair, which the next restore checks.
- A certified device that can read the cloud value and finds that it names no pair the server holds,
  or a pending one, says so and offers the setup again (or confirms, if it holds the password's
  session).
- Residual risk: several setups interleaved with crashes can leave a cloud value whose pair is gone.
  It is visible (the two bullets above), and the recovery key still works.
- Setup, password change and confirm need a session of a certified device
  ([identity-and-auth](identity-and-auth.md#sessions-without-a-device-certificate)).

#### Pepper transport

The server never sends `pepper` as plain JSON, so a TLS-terminating proxy or a request log never
holds it (with the cloud blob it would allow the offline brute force this section rules out):

```
pepper_key    = HKDF(session_key, "moneta:escrow-pepper:v2")      // session_key: the escrow OPAQUE session key
sealed_pepper = 0x02 ‖ nonce (24) ‖ XChaCha20-Poly1305(pepper_key, nonce, pepper,
                    AAD = lp("moneta:escrow-pepper:v2", user_id, server_name))     // 73 bytes
```

- `sealed_pepper` (base64url) is the only place `pepper` leaves the `keys` role; it comes in the
  escrow check finish answer after a successful OPAQUE finish. The client opens it with the
  session key it just derived; a wrong `session_key`, `user_id` or `server_name` fails the AEAD.
- A blob that does not open, or has another leading byte, is a failed escrow restore: the client
  says the server's answer is invalid and offers the recovery key. It never retries with a
  different construction.
- A server logs neither `pepper` nor `sealed_pepper` (INVARIANT #3 applies to escrow answers).
- The known-answer vector for this construction goes into `vectors-v2.json` before the Phase 1b
  freeze (INVARIANT #8); no second vector file.

## Records

Every piece of space data — transactions, categories, budgets, messages, membership, keyring,
snapshots — is a record.

```
inner      = { payload, deleted, seen, keyringHead }
AAD         = lp(space_id, record_id, epoch, schema_version, author_device_id, version, dev_seq,
                 prev_hash)
plaintext   = pad(JSON(inner), 256)
ciphertext  = XChaCha20-Poly1305(K, nonce, plaintext, AAD)      // K = EK_epoch, HK_epoch or K_pub
signed      = lp("moneta:record:v2", format, AAD, nonce, SHA-256(ciphertext))   // format = 1
signature   = DSK.sign(signed)
record_hash = SHA-256(signed)
prev_hash   = record_hash of the same device's record with dev_seq − 1 in this space
              (any record_id, any version); 32 zero bytes when dev_seq = 1
```

- **Per-device hash chain.** Each device's writes in a space form a chain through `prev_hash`, so a
  device (or a server colluding with one) cannot show different histories to different readers
  without the fork being detected wherever two readers' records meet. Superseded versions keep
  their link through their stub, which holds every field `record_hash` needs.

- `record_id` is a client-generated UUIDv7 (INVARIANT #7). `schema_version` is in the AAD and also a
  plaintext column (INVARIANT #5).
- Padding to a multiple of 256 bytes hides payload length.
- **`format`** (`uint`) is a plaintext envelope field naming the record format; this spec defines
  `format = 1`. It is bound by the signature (and so by `record_hash` and the `prev_hash` chain),
  not by the AAD, whose field list (INVARIANT #4) is the same for every format. See
  [§ Record format](#record-format).
- `version` (per-record counter, 1 for a new record) and `dev_seq` (per device and space) are
  plaintext envelope fields, bound by the AAD — see
  [below](#integrity-against-a-withholding-server).
- Clients verify, in order: signature → device cert → author's UMK (pinned or verified) → author is
  a member with write rights at that epoch → `format` known → AEAD with AAD. Any failure is a clear
  error, never a silent `null` — except the "hidden from me" case below and an unknown `format`
  ([§ Record format](#record-format)).
- **Key class by trial decryption.** No marker says which key a record uses (a marker would tell
  the server which records are hidden edits of pre-join history). The reader tries `EK_epoch`, then
  `HK_epoch` if it holds it, then `K_pub` (`epoch` records only, [below](#keyring-and-epochs)). A
  record whose signature chain verifies but which no held key opens is:
  - **hidden from me** for a reader without `HK_epoch` (a from-join member). The record still counts
    for integrity accounting; a client setting chooses between hiding it entirely (default) and
    showing a "hidden from me" placeholder;
  - **an error** for a reader that holds every key of that epoch (a member wrote garbage);
  - **superseded**, not an error, when it is under the keys of a transition the reader did not
    apply ([below](#concurrent-transitions)).
- Clients keep the highest `version` per record and reject a lower one (no silent rollback). This
  covers only records already seen — see [below](#integrity-against-a-withholding-server).
- **Deletion** is an encrypted, signed update with `deleted: true`. The server's `deleted_at` is only
  a purge hint; clients never trust it.
- An update is always encrypted with a key of the **current** epoch, so a revoked member cannot read
  edits to old records. Whether `EK` or `HK` is used follows [D18](spaces.md#history-visibility).
- **`inner` JSON** ([§ JSON forms](#json-forms)) is a closed object with exactly four keys:
  - `payload`: the payload of the record's kind ([below](#record-kinds)), or `null` exactly when
    `deleted` is `true`. A deletion carries no content, so it re-encrypts nothing of the old content
    under newer keys. `packages/crypto` enforces this rule when writing and reading records, as
    does the `RecordInner` schema. A breach is `invalid` (`bad_payload`, W3).
  - `deleted`: boolean.
  - `seen`: an object keyed by canonical `device_id`, each value a `dev_seq` ≥ 1. Readers set no
    count cap beyond what fits in `limits.max_record_size` once padded; a writer lists only devices
    of users who are members in its applied state ([rule 4](#integrity-against-a-withholding-server);
    a closing checkpoint also lists removed users' devices,
    [rule 6](#integrity-against-a-withholding-server)).
  - `keyringHead`: `{ recordId, version, hash }` (`hash` 32 bytes) or `null` (rule 4 below).

### Record kinds

| `kind`                                             | Space kinds | Key class     | Payload                                                              |
| -------------------------------------------------- | ----------- | ------------- | -------------------------------------------------------------------- |
| `transaction`, `category`, `wallet_meta`, `budget` | `ledger`    | `EK` / `HK` ¹ | [spaces.md § Wallet payloads](spaces.md#wallet-payloads)             |
| `opening_snapshot`                                 | `ledger`    | `EK` ²        | [spaces.md § Wallet payloads](spaces.md#wallet-payloads)             |
| `linked_chat`                                      | `ledger`    | `EK` ²        | [spaces.md § Wallet payloads](spaces.md#wallet-payloads)             |
| `message`                                          | `chat`      | `EK` / `HK` ¹ | [spaces.md § Chat](spaces.md#chat)                                   |
| `contact`                                          | `personal`  | `EK`          | [identity-and-auth § Contacts](identity-and-auth.md#contacts)        |
| `cross_sign`, `device_revocation`, `umk_rotation`  | `personal`  | `EK`          | `{ kind, …signed object JSON }` ([§ JSON forms](#json-forms)), below |
| `checkpoint`                                       | every       | `EK`          | below                                                                |
| `membership`, `key_share`, `member_list`           | every       | `EK`          | [§ Keyring and epochs](#keyring-and-epochs)                          |
| `epoch`                                            | every       | `K_pub`       | [§ Keyring and epochs](#keyring-and-epochs)                          |

¹ `EK`, or `HK` for a new version of a record a from-join member must not see
([D18](spaces.md#history-visibility)).

² Never `HK`: every version and re-write is under `EK`, so every member can read it
([spaces.md § `linked_chat`](spaces.md#the-wallets-chat-linked_chat),
[§ Snapshot selection and cutoff](spaces.md#snapshot-selection-and-cutoff)).

- Every payload is a closed object whose `kind` is a value of this table. A `kind` outside its space
  kinds or under a key class the table does not give it is `invalid` (`bad_payload`, W3).
- **`checkpoint`**: `{ kind: "checkpoint", floors: { <device_id>: <dev_seq ≥ 1> } }` (rule 7), with
  no reader cap beyond `limits.max_record_size`, as `seen` (a writer lists only devices of users who
  are members in its applied state, as in rule 4; the `seen` of a closing checkpoint, rule 6, also
  lists removed users' devices); `seen` and `keyringHead` stay in `inner`
  (rules 6 and 7). Always under `EK`: every member needs it for accounting.
- **Personal-space signed objects**: `{ kind: "cross_sign", object, signature }`,
  `{ kind: "device_revocation", object, signature }` and
  `{ kind: "umk_rotation", object, signatures: { old, new } }`. A `umk_rotation` is written to the
  personal space as well as published in the key directory, like a `device_revocation`, so the
  user's own devices get it with record integrity accounting (`dev_seq`, `prev_hash`). A signature
  that fails is `invalid` (`bad_payload`, W3).
- **`schema_version`** is one number for the whole payload set, not one per kind. The v2 set is
  `schema_version = 1` (no v1 data exists); a change to any kind's payload bumps it, and `migrate`
  steps the whole set from _n_ to _n + 1_.
- Chat edits and reactions are Phase 8 additions, not v1 kinds (INVARIANT #24).

### Integrity against a withholding server

The rollback guard above protects only records a client has already seen. Without more, a server
can: serve a fresh or restored device an older version of a record; drop a record entirely; and —
worst — hide an `epoch` or `membership remove` record from some members, so they keep writing under
the old epoch, which the revoked member can still read. That is a confidentiality failure, not just
availability. The rules:

1. **`version`, `dev_seq` and `prev_hash` are plaintext, signed fields** (envelope columns, all in
   the AAD).
   `dev_seq` counts every record a device writes in a space (1, 2, 3, …, any record, any version).
   Neither leaks anything new: the server already sees every write per `author_device_id` and every
   replacement of a `record_id`.
2. **Every other copy leaves a stub.** The row is the LWW maximum of the accepted copies of a
   record ([sync-protocol § Conflicts](sync-protocol.md#conflicts)); for each other one, and for
   each push it refuses by an epoch or transition rule from a non-revoked device of a user in the
   tip's `sealed` ([sync-protocol § Push](sync-protocol.md#push)), the server keeps
   `(space_id, record_id, version, author_device_id, seq, dev_seq, prev_hash, epoch,
schema_version, format, nonce, SHA-256(ciphertext), signature)` — about 200 bytes, no ciphertext —
   and pull returns it in `seq` order. A stub verifies with the same signature as the full record. A stub
   with no row is checked for shape, certificate chain (revocation cutoff included), signature and
   ordering only, not for membership at its `epoch`: the reader may hold no state there (a refused
   transition into an epoch it never applies). Stubs are purged with tombstones (90 days).
3. **Accounting rules for readers:**
   - every `(author_device_id, dev_seq)` from 1 to the highest seen must be present as a record or a
     stub (or fall before the purge horizon);
   - a `version` _n_ > 1 is valid only if some version _n − 1_ of the same record is present, or
     the version _n_ copy's own `dev_seq` is below its device's floor (rule 7). This
     also stops a member from writing `version = 2^53` to freeze a record: they would have to push
     every intermediate stub;
   - `version` ≤ 2³¹ − 1;
   - a stub counts as present but holds no content, and a reader cannot tell a refused push's stub
     from one the server made of an accepted copy. A stub is **on top** when it is the LWW winner
     among the held valid copies at the highest version its record has a held valid copy of
     (version-1 stubs included); an LWW loser's stub, or one under a later version, never is. A stub
     on top marks the space incomplete
     (rule 4); W5 then names its `author_device_id` as a possible cause. Once that device is revoked
     or its user is not a member in the applied state, that W5 becomes a badge naming the device
     (W5 again if re-added). Every refused record therefore gets a signed next version from its
     author (rule 8);
   - for each device, the record or stub at `dev_seq` _n_ carries `prev_hash` = `record_hash` of the
     one at _n − 1_ (32 zero bytes at 1). A mismatch, or two different records with the same
     `(author_device_id, dev_seq)`, is **equivocation**: the client flags that device
     ([client-verification W9](client-verification.md#warning-catalogue)). Below a purge floor
     (rule 7) the chain is checked only from the oldest retained link.
4. **Inside `inner`**, every record carries `seen: { deviceId: highest dev_seq held }` for the space
   (every non-revoked device that has written in the space and whose user is a member in the
   author's applied state: at most 30 with the caps in [`spaces.md`](spaces.md#spaces); a removed
   user's devices drop out at the transition that removes them, except in a closing checkpoint,
   rule 6; readers cap nothing) and `keyringHead` (`{ recordId, version, hash }`, `hash` being the
   `record_hash`, of the `epoch` record of the newest transition the author has applied, null
   before genesis; in an `epoch` record, its parent, [below](#epoch-transitions)). A `keyringHead`
   matches only the record with that `record_hash`. A held record that references something the
   reader lacks marks the space **incomplete**: the client re-pulls; if it is still missing after a
   full resync, it shows "the server is withholding data" and treats balances as unconfirmed
   ([client-verification W5](client-verification.md#warning-catalogue)).
5. **Writers**: never write under an epoch older than the newest one the client applied
   ([below](#concurrent-transitions)), and never write while a held record references a
   `keyringHead` the client lacks or a pending transition's `epoch` record, while it holds the
   `epoch` record of a pending candidate on the newest `epoch` record it applied (it may hide a
   `remove`), while it
   holds a stub at an epoch above the newest it applied with no later version from that stub's
   author (it may hide a transition), or while it shows a warning that blocks writing
   ([client-verification W16, W19, W20, W21, W23](client-verification.md#warning-catalogue)). A block
   caused by a held record or stub is W5b and names that record's or stub's author device; any
   member device can thus pause writes, visibly, until a room admin removes that member's user. A
   W5b block, or a rule-4 W5, caused by a record or stub from a device whose user is not a member in
   the applied state clears; a badge naming that device stays (W5b / W5 again if that user is
   re-added while the cause is held). Revoking that device alone clears neither: a retired device's
   record may name a withheld `remove`. Only the rule-3 W5 of a stub on top also clears on
   revocation (its rule-5 block, if any, stays). A room admin's transition that removes that user is
   not blocked by blocks caused by that user's devices alone. Neither exit applies to a block from a
   pending candidate's `epoch` record, or from a stub above the applied epoch by a device of an
   admin in the applied state: it lasts as long as its cause.
6. **Checkpoints** close the tail gap (the newest writes, which no later record references yet): a
   client writes a small `checkpoint` record (`seen` + `keyringHead` only) right after applying a
   keyring change and at most once a day per space it opened. A device keeps one `checkpoint`
   record per space and updates it in place; closing checkpoints are the one exception.

   **Closing checkpoint.** It keeps the evidence of a removed user's writes. Right after a device
   applies a transition that removes a user, and before any other write in that space, it writes one
   extra `checkpoint` record, with a new `record_id`, never updated afterwards. When its push is
   refused and redone (rule 8), it keeps the same removed devices in `seen`. For each user the transition
   removes, `seen` includes every device for which the writer holds verified evidence in this space,
   revoked or not, at its highest verified `dev_seq`. Rule 4 still excludes revoked devices of current
   members. The closing checkpoint's `floors` leave removed users' devices out.
   The device that wrote the transition always writes it; another
   device only if it holds a higher `dev_seq` for one of those devices than every closing checkpoint
   it holds. Its `seen` is bounded by the devices of the members before the removal and of the members
   after it. Readers need no extra rule: every held record's `seen` counts, so a withheld last write
   of a removed user is a gap: W5, a badge (rule 3). Residual risk: after the 90-day purge of a
   removed user's superseded copies, a reader may show that badge for writes that were only purged.

7. **Purge horizon.** A `checkpoint` also carries `floors: { deviceId: dev_seq }`: for each device
   of a member user in the writer's applied state (as `seen`, rule 4), the highest `dev_seq` up to
   which the writer has verified the space complete. A removed user's devices drop out of `floors`,
   closing checkpoints included; a W5 caused by such a device is a badge, not a block (rule 3).
   Stubs and tombstones are purged after 90 days; a reader accepts a gap in a device's `dev_seq` only below the
   highest floor for that device among the valid checkpoints it holds (from non-revoked member
   devices). A malicious member colluding with the server can thus hide old records — accepted, since
   members can already write. A writer's floor never passes a stub on top whose author can still
   write (device not revoked, user a member in the applied state); a reader ignores a held floor
   that does. A client that held a badged stub on top (rule 3) keeps the badge after purge; a fresh
   client derives nothing from a purged stub (a gap above the floor is W5).
8. **Counters persist.** A device stores its `dev_seq` and last `record_hash` per space with its
   keys. Every sealed copy and its chain fields are immutable, even before its first push. The
   author retains and submits it unchanged until receipted as a row or a stub (rule 2); it never
   re-pushes an acknowledged copy, even after a losing pull. Only unsealed intent may be re-encrypted
   before submission. Writer rule 5 blocks sealing new links; it does not block unchanged delivery
   of links already sealed, subject to server authorization. The detailed receipt and conflict
   rules are in [sync-protocol § Signed offline retries](sync-protocol.md#signed-offline-retries).
   Following receipt of a refused stub, a refused ordinary record is redone under the same
   `record_id` at the next version, or deleted by a signed deletion version; a refused transition is
   redone as a new one if still valid and authorized
   ([§ Concurrent transitions](#concurrent-transitions)) and each of its records is withdrawn
   ([Keyring withdrawals](#keyring-withdrawals)). A redo is a new signed link under the newest
   applied epoch, subject to rule 5, using the next unused `dev_seq` and the actual last sealed
   `record_hash` as `prev_hash`. An accepted LWW loser needs no redo merely because it lost.
   Discarding sealed intent means writing a signed deletion version after receipt, never dropping
   its chain link. A device that loses its counters (wiped, restored from backup) registers as a new
   device rather than reuse its `device_id`.

Residual risk, accepted for v1: a server that isolates a member completely (that member never
receives any record written after the revocation) can keep them writing under the old epoch until
they next receive one.

### Envelope — exactly this much is visible to the server

```sql
create table records (
  space_id         uuid     not null,     -- shard key
  record_id        uuid     not null,     -- uuidv7, generated by the client
  seq              bigint   not null,     -- per space, assigned by the server
  epoch            integer  not null,
  schema_version   smallint not null,
  format           smallint not null,     -- record format, signed (1 .. 32767)
  author_device_id uuid     not null,
  version          integer  not null,     -- per-record counter, signed (1 .. 2^31-1)
  dev_seq          bigint   not null,     -- per author device and space, signed
  prev_hash        bytea    not null,     -- record_hash of the device's dev_seq - 1, signed
  nonce            bytea    not null,
  ciphertext       bytea    not null,
  signature        bytea    not null,
  updated_at       timestamptz not null,  -- server write time
  deleted_at       timestamptz,           -- purge hint only
  primary key (space_id, record_id)
);
create unique index records_space_seq on records (space_id, seq);
create unique index records_space_dev_seq on records (space_id, author_device_id, dev_seq);

create table record_stubs (               -- copies other than the row, no ciphertext
  space_id         uuid     not null,     -- shard key
  record_id        uuid     not null,
  version          integer  not null,
  seq              bigint   not null,     -- accept seq, returned by pull
  epoch            integer  not null,
  schema_version   smallint not null,
  format           smallint not null,
  author_device_id uuid     not null,
  dev_seq          bigint   not null,
  prev_hash        bytea    not null,
  nonce            bytea    not null,
  ciphertext_hash  bytea    not null,     -- SHA-256(ciphertext), as signed
  signature        bytea    not null,
  superseded_at    timestamptz not null,  -- purge after 90 days
  primary key (space_id, record_id, version, author_device_id)
);

create table push_refusals (              -- why a stored stub was refused; never returned by pull
  space_id         uuid     not null,     -- shard key
  record_id        uuid     not null,
  version          integer  not null,
  author_device_id uuid     not null,
  reason           text     not null,     -- an error code (sync-protocol § Errors)
  created_at       timestamptz not null,
  primary key (space_id, record_id, version, author_device_id)
);
```

A `push_refusals` row is written in the same atomic partition write as its refused stub and purged
with it. It holds only ids, an error code and a time (INVARIANTS #1, #22). It lets a retried push
get its refusal again ([sync-protocol § Push](sync-protocol.md#push)).

This is the Postgres adapter's form; other adapters store the same fields (see
[`server.md`](server.md#storage-ports)). **Banned columns**: `amount`, `currency`, `occurred_at`,
`category_id`, `type`, `note`, `merchant`, `balance`, `body`, `sender_name`, or anything from which
financial information or message content can be inferred (INVARIANT #1).

`version`, `dev_seq` and `prev_hash` carry no financial meaning: the server already sees every write
per device and every replacement of a `record_id`, and `prev_hash` is a hash of envelope fields it
already stores. Nor does `format`: it only names the record format, a matter of app version.

### Record format

`format` selects everything below the signature: the AEAD, the padding, the `inner` layout and the
key-class trial order (with the keys it tries). The signed input, its label, the AAD field list and
the signature algorithm are the same for every `format`.

| Change                                                                     | Bump                                           |
| -------------------------------------------------------------------------- | ---------------------------------------------- |
| A record kind's payload schema (fields, Zod schema); crypto unchanged      | `schema_version`                               |
| AEAD, padding, `inner` fields, key-class trial order or keys               | `format`                                       |
| Signed input (label, fields, order), AAD fields or the signature algorithm | a new label `moneta:record:v3`, not a `format` |
| `encFile` / `wrappedFileKey` encryption                                    | the referencing record's `format`              |

A new label is a protocol version, not a `format`: an older reader fails its signature (W3), so it
ships only as a coordinated upgrade (EDGE-CASES EC-36).

- **Readers.** A reader supports every `format` from 1 to its newest; `0` or a value above 32767 is
  `malformed`. It acts on `format` only after the signature, certificate chain, membership and
  ordering, so a server that changes `format` breaks the signature (W3). At an epoch above the
  newest one the reader applied it cannot read membership, so such a record is checked like a
  stub with no row ([rule 2](#integrity-against-a-withholding-server): shape, certificate chain
  with revocation cutoff, signature, ordering), and its membership is checked at the re-run after
  the upgrade. A record whose chain
  verifies with a `format` newer than the reader supports is not an error and is not dropped: it
  enters `records_enc` as `newer_format`, counts for integrity accounting (`dev_seq`, `prev_hash`,
  version chain, present for rule 3), never reaches a derived table, never stalls sync, and shows
  [client-verification W23](client-verification.md#warning-catalogue). Its `seen` and
  `keyringHead` stay unread, as for a hidden record. After an app upgrade the client re-runs every
  `newer_format` record from `records_enc` through the pipeline, with no re-pull.
- While the LWW winner is unreadable, the stale derived row comes from the highest verified
  readable copy below it in LWW order. Live application and rebuild use only the held evidence,
  regardless of arrival order. There is no stale row if no such copy exists, if the highest
  readable copy is a verified deletion or if the winner is deleted or `hidden`. For a
  `newer_format` winner the stale row carries the W23 badge and balances that include it are
  unconfirmed.
- A `newer_format` record at an epoch above the newest one the client applied may be a transition
  (a `remove` included). While it holds one, the client writes nothing in that space (writer
  rule 5, W23 blocking on write) and holds every decision on a transition into that epoch whose
  `epoch` record has a higher `seq`. This block has W5b's exits (rule 5): it clears, leaving the
  badge, once the record's author's user is not a member in the applied state (W23 blocking again
  if that user is re-added while the record is held), and it does not block a room admin's
  transition that removes that user. It lasts as long as its cause while the
  author is a room admin in the applied state.
- **Writers.** A writer writes every record at the newest `format` it supports. Versions of one
  record may carry different `format`s; readers order them only by `(version, author_device_id)`,
  never by `format`. A client never writes a new version of a record whose LWW winner (row or
  stub) is `newer_format`.
- The server reads `epoch` records ([below](#keyring-and-epochs)), so it refuses a transition batch
  whose `epoch` record has a `format` it does not know with a retryable error and no stub; the
  author retries the same push, not a W12 redo, until the server is upgraded. It stores every
  other record's `format` as given.

## Keyring and epochs

Membership and keys are records in the space itself, signed by an admin's device (a leave by the
leaver's own, [below](#roles-and-leaving)). The server's `space_members` table is only an
access-control index; clients rebuild the member list from the records.

| Record kind   | Content                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| `membership`  | `{ userId, serverName, action: add \| remove \| role, role, historyFrom? }`            |
| `epoch`       | `{ epoch, sealed: [{ userId, serverName, role, enc, ct }] }`                           |
| `key_share`   | `{ userId, serverName, enc, ct }`: older keys for a member upgraded to `all`           |
| `member_list` | `{ members: [{ userId, serverName, role, historyFrom? }] }` (state after a transition) |

```
bundle     = flags (1 byte, 0x01 = HK present) || EK (32) || HK (32, zero bytes when absent)
sealed     = HPKE.Seal(pk = UEK_pub(recipient),
                       info = lp("moneta:space-key:v2", space_id, epoch, user_id, server_name),
                       aad = empty, pt = bundle)                   // enc 32 bytes, ct 81 bytes
K_pub      = HKDF(space_id, "moneta:keyring-public:v2")             // public by construction
```

- One fixed-size bundle per recipient, so the server cannot tell from-join members (no `HK`) from
  full-history members.
- An `epoch` record is encrypted under `K_pub`, which anyone (the server included) can derive: its
  content is HPKE ciphertexts, member ids and roles; the server reads it to check transitions
  ([sync-protocol § Push](sync-protocol.md#push)). This keeps the envelope uniform and lets a
  joiner read the record that admits them without any earlier key. Only `epoch` records use
  `K_pub`; a reader rejects any other kind found under it.
- A `key_share` seals `list({ epoch, bundle })` with
  `info = lp("moneta:key-share:v2", space_id, record_id, user_id, server_name)` and is itself an
  ordinary record under the current `EK`.

- Keyring payloads carry a `kind` discriminator: `membership` | `epoch` | `key_share` |
  `member_list`. `enc` and `ct` are base64url without padding ([§ JSON forms](#json-forms)); `role`
  is `admin` | `member`.
- Keyring records are signed like any record and written once at `version` 1. The only exception
  is [withdrawal of a refused record](#keyring-withdrawals).
- **Revoke = new epoch** for future writes: new `EK`/`HK` sealed to the remaining members. Old records
  keep their epoch; remaining members keep old keys. Cost O(members), not O(records), and no large
  transaction. Re-encrypting history is optional and lazy.
- A new member receives the epoch keys their history setting allows ([D18](spaces.md#history-visibility)).

### Keyring withdrawals

**Writer.** For each record of a refused transition, its version-1 device writes a signed
deletion at version 2 under the same `space_id` and `record_id`. If that withdrawal is itself
refused, write version _n + 1_ only after applying a newer epoch than the one used for
withdrawal _n_. Each step requires a matching `refused_stub` receipt for the immediately
preceding copy ([Signed offline retries](sync-protocol.md#signed-offline-retries)). A pulled
stub alone never suffices. Hold W12 while a refusal cannot be resolved.

Each withdrawal is an ordinary write under the newest applied `EK`, with a fresh chain link
([Integrity](#integrity-against-a-withholding-server) rules 5 and 8). A demoted member with
write rights can still withdraw. A removed user or revoked device cannot write. Redoing the
transition itself follows [Concurrent transitions](#concurrent-transitions) separately.
The server applies the usual [push rules](sync-protocol.md#push), including epoch checks and
refusal of higher versions over records accepted in a transition batch.

**Reader.** Require a verified **row** at version 2 or higher from the version-1 device in
the same space and record, opened under its epoch's `EK` as `deleted: true`, `payload: null`.
Check ordinary write authority at that epoch and the device revocation cutoff. Readers need
no refusal receipt. A stub or server deletion hint proves no deletion. Without the key, keep
the ordinary [decryption verdict](client-verification.md#record-pipeline) and give the
copy no withdrawal effect. A higher copy alone cannot clear the unresolved keyring stub's
W5 or badge. Reassess as keys and versions arrive, in either order.

[Integrity](#integrity-against-a-withholding-server) rules 3 and 7 apply throughout. A refused
version-2 stub can supply version 3's predecessor. If purged, the gap needs the usual floor
exception for version 3's own `dev_seq`. A floor cannot supply a missing version 1's kind or
author. With no matching version 1 held, retire nothing. Missing evidence above the floor
remains W5 after full resync. Any other edit or deletion of a known keyring record is W10,
including a higher version carrying content.

- With version 1 held only as a stub, the withdrawal clears its stub warning and excludes
  its transition from candidacy. A withdrawn covered role change adds nothing at `e+1`.
  A `keyringHead` naming a withdrawn `epoch` still names a missing record (rule 5, W5b
  naming its author device). Other gaps and stubs on top retain their own warnings.
- With version 1 held as a row, even if it arrives later, preserve its candidacy and show
  [W22](client-verification.md#warning-catalogue) naming the device and server, without a
  write block. A withdrawal is never a transition or W14 record and never changes state
  or reverses an applied branch.

If a `record_id` collides, a later version follows its own device's held version 1 (row or
stub). If that device wrote several, a keyring copy takes precedence. If it wrote none that
the reader holds, the later version follows an ordinary version 1 the reader opened, if any.
Otherwise the rules above still apply (W10 over a keyring row, unknown kind for a stub).
Reassess when a missing version 1 arrives. An accepted keyring record keeps its id even
against an ordinary copy: only a valid withdrawal is allowed over it.

### Sealed opening balances

The `opening_snapshot` payload
([spaces.md § Snapshot selection and cutoff](spaces.md#snapshot-selection-and-cutoff)):

```
{ kind, userId, serverName, historyFrom, admissionHash, balanceSealVersion: 2,
  sealedBalances: [{ userId, serverName, enc, ct }], config, configStale,
  cut: { <device_id>: <dev_seq ≥ 1> }, coveredIds: [<record_id>], coveredIdsComplete }

info = lp("moneta:opening-balance:v2", space_id, record_id, version, balanceSealVersion,
          user_id, server_name)                     // version, balanceSealVersion: uint
enc, ct = HPKE.Seal(pk = UEK_pub(recipient), info, aad = empty, pt = pad(JSON(balances), 256))
```

- The outer `userId`, `serverName` name the from-join member; `historyFrom` is a `uint`,
  `admissionHash` a `hash`; `configStale` and `coveredIdsComplete` are booleans.
- One entry per distinct recipient: that member and the current full-history members, each only with
  a UEK that passes INVARIANT #13. `userId`, `serverName` in `info` are the recipient's. A member
  admitted later cannot open an earlier entry.
- Padding hides the number of digits from later from-join members, who can read the outer record.
- A reader rejects an unknown `balanceSealVersion`, bad padding or invalid balance JSON: the view is
  unconfirmed.

### Genesis

A space's genesis is its creator's transition into `epoch = 0` ([below](#epoch-transitions)): exactly
one `membership` record (the creator's `add`, role `admin`), a `member_list`, and an `epoch` record
whose `keyringHead` is null, checked against an empty state that needs no admin. The creator is the
first admin. Before pinning a genesis or applying any transition, a device adopts the chain (by
parent links) of the `epoch` record with the highest `epoch` that its own user's records (signed by
devices chaining to its own UMK) name as `keyringHead`: it pins that chain's genesis and applies
its transitions. It opens its own user's records, before adopting any chain, by trial-decrypting
each with the `EK` of every held `epoch` record of that record's epoch that seals to its user, and
counts none from a device above its revocation cutoff. If two named records are not on one chain:
W16. Only with no such record does it pin the first genesis it verifies (a from-join member: its
admitting transition). Any other `epoch = 0` record is ignored ([client-verification W15](client-verification.md#warning-catalogue)).
No other signed object establishes a space.

### Epoch transitions

Every `add`, every admin's `remove` and every role change starts a new epoch (a leave starts none,
[below](#roles-and-leaving)); so do a device revocation, a from-join invite and a periodic rotation.
A transition into `e+1` is written by one device, in one push batch, with consecutive `dev_seq`,
once every record its `seen` covers has a `seq` (a stub's counts), and carries exactly:

1. zero or more `membership` records with `action` `add` or `remove`, each for a different user,
   never a `remove` of the transition's own author;
2. a `member_list` (the state at `e+1`) if it adds anyone;
3. last, one `epoch` record, under `K_pub`, whose inner `epoch` equals its envelope `epoch` (`e+1`)
   and whose `keyringHead` names the `epoch` record of `e` it builds on (its **parent**).

Records 1–2 are under `EK_{e+1}`. A record belongs to the transition only if it has the `epoch`
record's envelope `epoch` and `author_device_id`, a lower `dev_seq`, and opens under the `EK` that
record seals.

The **state at `e+1`** is the state at `e`, then the transition's `add` / `remove` records, then the
role changes at `e` that the `epoch` record's `seen` covers (`dev_seq` ≤ its entry for their
device): per target, only the last one in ascending `(author_device_id, dev_seq)` order survives
(`author_device_id` compared bytewise on canonical text, the comparison LWW uses; here the highest
wins); a surviving change whose target is not a member after the transition's `add` / `remove`
records is **skipped**; then net promotions, then net demotions, each in that ascending order of
its surviving change, a demotion that would leave no admin being **skipped**; then a cleared
`historyFrom` for each member upgraded by a covered `key_share` ([below](#roles-and-leaving)). The
`member_list`, the `sealed` check and replay all use this one definition.

- **Complete.** A reader holds a transition complete when it holds every `dev_seq` of that device up
  to the `epoch` record and every record its `seen` covers (rule 3
  [above](#integrity-against-a-withholding-server)), and has applied its parent (except a from-join
  joiner's admitting transition). A stub in its range (that device's `dev_seq`s at the `epoch`
  record's envelope `epoch` below it) with no later version from its device, or a covered stub on
  top (rule 3) at `e` from a device of an admin in the state at `e`, keeps it incomplete: pending,
  then W5 after a full resync, never invalid. Any other covered stub on top is only rule 3's W5 (or
  badge) for the space.
- **All or nothing.** The transition is valid only if all of it is: its author is an admin in the
  state at `e`; each `add` names a non-member and each `remove` a member; the state at `e+1` keeps
  an admin and at most 6 users; the `member_list` equals that state; and the `sealed` recipients are
  exactly its members with their roles, one bundle each. Otherwise the whole transition is ignored
  ([client-verification W10](client-verification.md#warning-catalogue)). Except the author check
  ([below](#concurrent-transitions)), only a complete transition, held fully as rows, is judged
  invalid (W10, and W19 where it applies). A transition that relies on a purge floor to establish
  completeness is never judged invalid: if validation fails, it stays pending (W5 after a full
  resync).
- `member_list` equality is set equality keyed by `(userId, serverName)`: `role` compared exactly,
  an absent `historyFrom` meaning full history; a duplicate key makes the list invalid.
- The joiner of an `add` receives `EK_{e+1}` from the `epoch` record. An `all` joiner receives older
  keys through `key_share` records under `EK_{e+1}`. A fresh **`all` joiner** first verifies its
  admission by the from-join rule below. It then opens those records from devices of admins in the
  admitted state (W10 for a non-admin author) and replays from genesis with the shared keys. It
  publishes keys and state only if replay applies the same admitting `epoch` record with the same
  members. Otherwise the admission stays pending (W5 after a full resync).
- A **from-join joiner** cannot replay earlier epochs. It takes the state at `e+1` from the
  `member_list` of the transition that admits it, trusting its author (the inviter) once that author
  is `admin` in the parent `epoch` record's `sealed` (readable under `K_pub`) and in the
  `member_list`, and checks the `sealed` list against it. Of several such transitions into one
  epoch it applies the lowest-`seq` one. It treats an admission as **superseded**, silently, when it
  holds a lower-`seq` competitor on the same parent whose author is `admin` in the parent's
  `sealed`, and waits for the redo (the inviter re-adds it at a later epoch, on top of the winner);
  only after a full resync without one does it raise
  [client-verification W21](client-verification.md#warning-catalogue), which names its inviter and
  the winner's author. A competitor into its admission's epoch that names a different parent raises
  W16. Every member that replayed the state at `e` itself
  checks the `member_list` against its own result and flags a mismatch
  ([client-verification W17](client-verification.md#warning-catalogue)).

### Roles and leaving

- An admin may add, remove, promote or demote anyone, admins included; no change may leave the
  space without an admin. A client refuses to write a demotion that leaves no admin in its view.
- A **role change** is a standalone `membership` record (`action: role`) from a device of an admin in
  the state at `e`, under `EK_e`. It takes effect in the state at `e+1` when that transition covers
  it, so the client that writes it writes, in the same operation, a rotation transition into `e+1`.
  Until a transition into `e+1` is applied it is verified, not yet effective; if that transition
  does not cover it, it is superseded and its author, if still an admin, writes it again with a new
  rotation. A skipped role change is never re-written; its author's device shows it with a badge.
- An **upgrade** from `from-join` to `all` is a `key_share` at `e` for a member with `historyFrom`,
  from a device of an admin in the state at `e`. When covered, it clears that member's
  `historyFrom` in the state at `e+1`; from then on bundles carry `HK` for it. A covered role change
  or upgrade held only as a withdrawn stub adds nothing to the state at `e+1`.
- A **leave** is a standalone `membership remove` of its own author's user, from any member, under
  `EK_e`. It starts no epoch and does not change the state by itself: an admin client that holds a
  leave writes, as soon as it can, a transition that removes the leaver. Until that transition the
  leaver is still a member and can read every record written under the keys it holds; after it, it
  receives no new key. The last admin's leave is valid but acted on only once another admin exists.
- Any other `membership` record outside a transition is ignored
  ([client-verification W14](client-verification.md#warning-catalogue)).

### Replay

A client rebuilds the member list and keyring from verified records alone, in `epoch` order, using
signed fields only, with the one exception [below](#concurrent-transitions). From the pinned genesis
(a from-join member: from its admitting transition), it applies for each `e` the winning transition
into `e+1`, which yields the state at `e+1`.

#### Concurrent transitions

Several transitions may compete for one `e+1` ([sync-protocol § Push](sync-protocol.md#push)). The
**candidates** are the transitions into `e+1` whose parent is the `epoch` record of `e` the client
applied.

- **Lowest `seq` wins.** The client takes candidates in the server `seq` order of their `epoch`
  records: one whose author is not an admin in the state at `e` is skipped at once (W10), with or
  without a purge floor; an incomplete one holds the decision (pending; W5 after a full resync); a
  complete, invalid one is skipped (W10), unless the purge-floor rule above keeps it pending; the
  first complete, valid one, once every lower-`seq` candidate is skipped, is
  **applied** and stays final. An honest server delivers in `seq` order and gives a batch one atomic
  `seq` range, so every client (online, offline or fresh) applies the same one.
- **Exception.** This is the only replay rule that reads `seq`: a narrow exception to signed fields
  only and to INVARIANT #27, accepted on 2026-12-16. The server can pick the winner but
  cannot read, forge or alter a transition, and a dishonest pick shows as W16.
- A writer applies its own transition only when it pulls it back, by the same rule, and writes
  nothing under `e+1` before that.
- A candidate with a higher `seq` than the applied one is **superseded**, silently (two from one
  device also raise [client-verification W9](client-verification.md#warning-catalogue)). A candidate
  with a lower `seq`, or a transition whose parent is a held `epoch` record the client skipped or
  superseded, raises [client-verification W16](client-verification.md#warning-catalogue) and changes
  nothing: the client keeps its branch and stops writing. A from-join joiner applies this rule only
  to transitions into epochs above its admitting one (at it, the joiner rule in [§ Epoch
  transitions](#epoch-transitions) applies; below it, it replays nothing). Only a misbehaving
  server, or an admin building on a transition the others skipped (W19), causes these; a new or
  wiped device stays on its own user's branch by [§ Genesis](#genesis), and a from-join joiner's
  superseded admission raises none.
- A record other than an `epoch` record whose `keyringHead` names a held `epoch` record of a
  transition the client skipped or superseded is **superseded** and flags its author's device
  ([client-verification W20](client-verification.md#warning-catalogue)); W20 blocks writing while
  that `epoch` record's `sealed` lacks a user of the client's applied state. That block, for every
  record naming `epoch` record E, clears once the client has applied a transition whose `epoch`
  record comes from E's author device with a higher `dev_seq` than E (its redo or a plain rotation),
  or once that device is revoked, or its user is not a member, or not an admin, in the applied
  state. A held but unapplied transition, a checkpoint, a withdrawal or any other record never
  clears it; the badge stays. W20 also names E's author. A record (any kind)
  naming a pending transition's `epoch` record waits until the decision and blocks writes (rule 5).
- Records of a transition the client did not apply, and records under its keys, are
  **superseded**: they count for integrity accounting (`dev_seq`, `prev_hash`, version chain) but
  never reach a derived table and never stall sync (INVARIANT #27).
- The losing author, and the author of a refused transition, redoes its change, if still valid, as a
  new transition on top of the newest epoch it applied: once after the refusal, then at most once
  per newly applied epoch (refused again with no new epoch, it holds W12). A losing author still an
  admin whose change is no longer valid writes a plain rotation instead, so that W20 clears. Every
  author then
  re-writes its own superseded and refused records (keyring records excepted: a refused one is
  withdrawn) as new versions under the newest applied epoch (writer rule 5), with the key class
  [D18](spaces.md#history-visibility) requires: for a from-join member admitted at or after the
  superseded record's epoch a re-write is pre-join, so it goes under `HK`. `linked_chat` is the
  exception: its re-write is always under `EK` (it holds only a space id, no transaction, so
  INVARIANT #14 holds). A re-write never goes
  under an epoch sealed to a user the losing transition removed; such a record waits, with a badge
  ([client-verification W18](client-verification.md#warning-catalogue)), until an epoch qualifies.
- Residual risk: a superseded record was readable by every recipient the losing `epoch` record
  sealed to. A re-write does not retract that.
- Residual risk, accepted 2026-12-18: a malicious room admin can freeze a space for the other
  members for good: an `epoch` record on a competitor they skipped, a complete but invalid
  lowest-`seq` tip whose `sealed` names its author the only admin (their pushes are refused), or a
  rival below a joiner's admission. That is no more power than validly removing everyone, and it is
  never silent: the first two end in
  [client-verification W19](client-verification.md#warning-catalogue), which the client derives
  from records it holds (the W16 parent or the server's tip is a complete transition, held as rows,
  that it skipped as invalid, W10) and which names that transition's author with their verified
  role; the joiner's ends in W21, which names both. Recovery is out of band (a new space).

### Other keyring rules

- Chat spaces also rotate periodically (e.g. weekly) to bound the damage of one leaked epoch key.
- A wallet membership change is mirrored to its chat by the rules of
  [spaces.md § `linked_chat`](spaces.md#the-wallets-chat-linked_chat).
- The keyring is an abstraction: a chat space may later take its epoch keys from an MLS group
  (RFC 9420 exporter) without changing records or sync.

## Files

```
fileKey        = 32 random bytes
encFile        = XChaCha20-Poly1305(fileKey, nonce, fileBytes)     → object storage
wrappedFileKey = XChaCha20-Poly1305(K, nonce, fileKey, AAD = lp("moneta:file-key:v2", space_id, record_id, epoch))
```

`K` is the key (epoch and class) of the record that references the file; `wrappedFileKey` lives in
that record's payload. A new epoch re-wraps only file keys of records that are updated, not files.

- `encFile` is stored as `nonce (24) ‖ ciphertext`; its version is the referencing record's
  `format` ([§ Composition](#composition)).
- An attachment in a payload is `{ id, mimeType, size, wrappedFileKey }`: `id` the media object id
  (`uuid`), `mimeType` text, `size` the plaintext byte count (`uint`), `wrappedFileKey` base64url of
  `nonce (24) ‖ ciphertext (48)` = 72 bytes (96 characters). A wrong length is `bad_payload` (W3); a
  key or file that fails to open shows the attachment as "could not be decrypted".

## Ephemeral events

Typing and composing indicators ([D22](spaces.md#presence-typing-and-composing)):

```
AAD        = lp("moneta:ephemeral:v2", space_id, epoch, from_device_id)
ciphertext = XChaCha20-Poly1305(K, nonce, pad(JSON(event), 256), AAD)  // K = EK or HK, current epoch
```

Padding keeps the server from telling `typing` from `composing` or learning whether a `recordId` is
present ([spaces.md](spaces.md#typing-chat-and-composing-wallet)).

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
  pickle     = 0x02 || nonce || XChaCha20-Poly1305(pickle_key, nonce, lp(UMK, UEK, list({ space_id, epoch, bundle })),
                                               AAD = lp("moneta:pickle:v2", user_id, server_name, device_id))
  ```

  Web: `pickle_key` is wrapped by a non-extractable WebCrypto AES-GCM key in IndexedDB, so no key is
  ever readable as raw bytes from storage. Desktop: `pickle_key` lives in the OS keychain. The web
  client never persists decrypted data (see [`sync-protocol.md`](sync-protocol.md#client-storage)).

## Encodings

Normative. `vectors-v2.json` covers each object below and freezes it at the end of Phase 1b.

### Field types

| Type          | Bytes                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| `text`        | UTF-8. `lp()` never normalises: callers pass the canonical form, validators reject anything else       |
| `label`       | ASCII `moneta:<purpose>:v2`                                                                            |
| `uuid`        | Canonical lowercase hyphenated text, 36 bytes (`space_id`, `record_id`, `device_id`, `transaction_id`) |
| `user_id`     | Canonical text `u_<base32>`, lowercase, no padding                                                     |
| `server_name` | Lowercase ASCII host (IDNA A-labels), `:port` only when not 443, exactly as stored at setup            |
| `uint`        | 8-byte big-endian unsigned (`epoch`, `version`, `dev_seq`, `schema_version`, `format`, counters)       |
| `time`        | `uint`, milliseconds since the Unix epoch (UTC); informational, never trusted for ordering             |
| `enum`        | ASCII text of the value as written in this spec (`retired`, `secure-enclave`, …)                       |
| `ed25519`     | Public key 32 bytes; secret key = the 32-byte seed; signature 64 bytes (RFC 8032)                      |
| `x25519`      | Public and secret keys 32 bytes                                                                        |
| `p256`        | Public key 65 bytes, uncompressed SEC1 (`0x04 ‖ x ‖ y`)                                                |
| `es256`       | Signature 64 bytes, raw `r ‖ s` (32 bytes each, big-endian)                                            |
| `key`, `hash` | 32 raw bytes (`prev_hash`, `record_hash`, commitments)                                                 |

- `device_id` uses the [device ID derivation](#device-id).
- ES256: key stores that return DER convert to raw. Verifiers accept both low and high `s` (hardware
  does not normalise), so nothing may deduplicate, index or hash on signature bytes.

### Composition

- `lp(f1, …, fn) = u32be(len(f1)) ‖ f1 ‖ … ‖ u32be(len(fn)) ‖ fn`, each field in its type's bytes.
- A struct: `enc(s) = lp(fields in the order this spec lists them)`; names are not encoded.
- An optional field: `0x00` when absent, `0x01 ‖ value` when present.
- A list: `u32be(n) ‖ lp(enc(item1), …, enc(itemn))`.
- A signature over an object: `Key.sign(lp(label, enc(object)))`. ES256 hashes its input with SHA-256.
- HKDF is HKDF-SHA256 with an empty salt and 32 output bytes unless stated; `HKDF(ikm, label)` uses
  the label's bytes as `info`.
- A stored AEAD blob (`backup_blob`, `escrow_blob`, pickle) is `0x02 ‖ nonce (24) ‖ ciphertext ‖ tag`;
  the leading byte is the format version.
- **Every encrypted or signed object names its version**, so a later app version can change it
  without mis-reading what is stored:

  | Object                                    | Version marker                                                            |
  | ----------------------------------------- | ------------------------------------------------------------------------- |
  | Record, stub                              | `format` (signed), label `moneta:record:v2`, `schema_version` (payload)   |
  | `backup_blob`, `escrow_blob`, pickle      | leading byte `0x02`, AAD label `…:v2`                                     |
  | Escrow cloud value                        | `v: 2`                                                                    |
  | `sealed_pepper`                           | leading byte `0x02`, AAD label `moneta:escrow-pepper:v2`                  |
  | Signed objects, `umk_fingerprint`         | label `moneta:<purpose>:v2`                                               |
  | HPKE space-key / key-share seal, bundle   | `info` label `…:v2`; carried in a record, so also its `format`            |
  | HPKE opening-balance seal                 | `info` label `…:v2` and `balanceSealVersion: 2`                           |
  | `wrappedFileKey`, `encFile`               | AAD label `moneta:file-key:v2`; the referencing record's `format`         |
  | Ephemeral event                           | AAD label `moneta:ephemeral:v2` (another version fails the AEAD, dropped) |
  | QR, device-link channel and messages, SAS | QR leading byte `0x02`; HKDF / AAD labels `…:v2`                          |
  | DPoP proof, access token                  | RFC 9449 `typ: dpop+jwt`; API path prefix `/_moneta/client/v1`            |

- `pad(m, 256) = m ‖ 0x80 ‖ 0x00…` up to the next multiple of 256 (at least one byte is always
  added); unpadding rejects anything malformed.
- JSON payloads (inside ciphertexts): UTF-8, in the forms of [§ JSON forms](#json-forms).

### JSON forms

Every JSON object of the protocol (record `inner` and payloads, signed objects, wire entries,
request and response bodies) maps spec fields this way; the Zod schemas implement exactly this.

- Field names are the spec names in camelCase (`server_name` → `serverName`).
- `text`, `uuid`, `user_id`, `server_name`, `enum` → a JSON string in the type's canonical form;
  validators reject anything else, never normalise it.
- `uint`, `time` → a JSON integer 0 … 2⁵³ − 1, narrowed where a field says so: `version`
  1 … 2³¹ − 1, `format` and `schema_version` 1 … 32767, `epoch` 0 … 2³¹ − 1, `dev_seq` and `seq` ≥ 1
  (a revocation cutoff may be 0).
- Bytes (`key`, `hash`, `ed25519`, `x25519`, `p256`, `es256`, nonces, ciphertexts, stored blobs) →
  base64url without padding, canonical (re-encoding the decoded bytes gives the same string), with
  the exact length where the type fixes one: 32 bytes = 43 characters, 64 = 86 (signatures),
  65 = 87 (`p256`), 24 = 32 (nonces).
- An optional field is an absent key, never `null`, unless the field says `null`.
- Every object inside a ciphertext or a signed object is closed: unknown keys are rejected. Wire
  bodies: [sync-protocol § Errors](sync-protocol.md#errors).
- **Signed objects** in JSON: `{ "object": <JSON form>, "signature": "<b64url>" }`, where the object
  holds the § Signed objects fields (a `device_cert` object has the keys `userId`,
  `serverName`, `deviceId`, `dskPub`, `securityLevel`, `createdAt`; `cutoffs` is
  `[{ spaceId, devSeq }]`). A `umk_rotation` is
  `{ "object": …, "signatures": { "old": …, "new": … } }`. The verifier rebuilds
  `lp(label, enc(object))` from the parsed fields; JSON key order and whitespace play no part.
- **Stored blobs**: `backupBlob` is base64url of the stored blob (113 bytes for format `0x02`). The
  escrow cloud value is `{ "v": 2, "pairId": <uuid>, "saltE": <16 bytes>, "escrowBlob": <57 bytes> }`.

### Signed objects

| Object              | Label                      | Fields, in order                                                                                                         | Signed by           |
| ------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------- |
| `device_cert`       | `moneta:device-cert:v2`    | `user_id`, `server_name`, `device_id`, `dsk_pub` (p256), `security_level` (enum), `created_at` (time)                    | UMK                 |
| `device_history`    | `moneta:device-history:v2` | `cert` (encoded device_cert), `revocation` (encoded device_revocation)                                                   | UMK                 |
| `uek_binding`       | `moneta:uek:v2`            | `user_id`, `server_name`, `uek_pub`                                                                                      | UMK                 |
| `device_revocation` | `moneta:device-revoke:v2`  | `user_id`, `server_name`, `device_id`, `reason` (enum), `revoked_at` (time), `cutoffs` (list of `{ space_id, dev_seq }`) | UMK                 |
| `umk_rotation`      | `moneta:umk-rotate:v2`     | `user_id`, `server_name`, `old_umk_pub`, `new_umk_pub`, `new_uek_pub`                                                    | old UMK and new UMK |
| `cross_sign`        | `moneta:cross-sign:v2`     | subject `user_id`, `server_name`, `umk_pub`                                                                              | the signer's UMK    |
| `handle_claim`      | `moneta:handle:v2`         | `user_id`, `username` (normalised text), `server_name`, `issued_at` (time)                                               | UMK                 |

Records, keyring bundles, files and ephemeral events use the formulas in their sections, with the
types above (`epoch`, `version`, `dev_seq`, `schema_version`, `format` as `uint`).

Other derived values:

```
umk_fingerprint = SHA-256(lp("moneta:umk-fp:v2", user_id, server_name, umk_pub))   // shown base64url
sso nonce       = SHA-256(lp(server_name, dpop_jkt, random_32))   // jkt: 32-byte RFC 7638 thumbprint
link_key        = HKDF(ikm = X25519(eph_new, eph_old), salt = qr_secret,
                       info = lp("moneta:device-link:v2", server_name, eph_pub_new, eph_pub_old))
link message    = XChaCha20-Poly1305(link_key, nonce, msg,
                                     AAD = lp("moneta:device-link-msg:v2", direction, counter))
                  // direction: enum old-to-new | new-to-old; counter: uint from 0 per direction
```

### SAS and QR

**Inbox envelopes.** The `ciphertext` of every inbox row starts with format byte `0x01`.
For `sas` and `verify`, use the following encoding (all labels and fields use § Encodings):

```
sender    = lp(user_id, server_name, device_id)
recipient = lp(user_id, server_name, device_id)
input     = lp("moneta:inbox-sign:v2", type, sender, recipient, transaction_id, step, body)
signature = DSK.sign(input)
info      = lp("moneta:inbox-seal:v2", type, recipient)
enc, ct   = HPKE.Seal(pk = UEK_pub(recipient), info, aad = empty,
                     pt = lp(sender, transaction_id, step, body, signature))
ciphertext = 0x01 || enc (32 bytes) || ct
```

`type` and `step` are enums. For `sas`, steps are `commitment`, `epk_b`, `epk_a`, in
that order; each body is 32 raw bytes. For `verify`, the step is `secret` and the body is
16 raw bytes. `transaction_id` is a UUIDv7. The sender checks the recipient's UEK binding
against its pinned or verified UMK before sealing. The receiver reconstructs the recipient
from its own identity, checks the sender device against the inbox address, resolves the
sender's certificate and known UMK, rejects revoked devices (no cutoff applies), and verifies
all signed fields before exposing the body. An initial SAS commitment may introduce a new
transaction ID; subsequent steps and verify messages must match the local exchange. The
client tracks expected steps and ignores duplicates for a completed step.

For `link`, the first old-to-new message is `0x01 || eph_pub_old (32 bytes) || sealed`;
subsequent messages in either direction are `0x01 || sealed`. Here `sealed` is the existing
LinkChannel message (`nonce (24 bytes) || ciphertext || tag (16 bytes)`), authenticated by the
QR-derived channel key, direction and counter. The receiver uses the first public key to
establish the channel and accepts it only when that first message authenticates. No device
signature is required for link messages. The application selects the first-message format from
its link state, and uses the established channel for the remaining messages.

**SAS**, over the to-device inbox; `A` starts and picks `transaction_id` (UUIDv7):

1. `A → B`: `transaction_id`, `commitment = SHA-256(lp("moneta:sas-commit:v2", transaction_id, epk_A))`.
2. `B → A`: `epk_B`.
3. `A → B`: `epk_A`; `B` checks the commitment.
4. Both compute
   `sas = HKDF(ikm = X25519(…), info = lp("moneta:sas:v2", transaction_id, epk_A, epk_B, user_id_A,
server_name_A, umk_A, user_id_B, server_name_B, umk_B), length = 6)`. Both UMKs are inside, so a
   match proves both sides hold the same keys; no extra MAC round is needed.
5. Shown as **7 emoji** (bits 0–41 of `sas`, big-endian, in groups of 6, indexing the table below)
   or **3 × 4 digits** (bits 0–38 in groups of 13, each plus 1000). On a confirmed match each side
   writes a `cross_sign` of the other's UMK (for two devices of one user: marks the device verified).

| 0–15                                                                                                                                                   | 16–31                                                                                                                                                                   | 32–47                                                                                                                                                                       | 48–63                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🐶 dog, 🐱 cat, 🐭 mouse, 🐰 rabbit, 🦊 fox, 🐻 bear, 🐼 panda, 🐯 tiger, 🦁 lion, 🐮 cow, 🐷 pig, 🐸 frog, 🐵 monkey, 🐔 chicken, 🐧 penguin, 🦆 duck | 🦉 owl, 🐴 horse, 🐝 bee, 🦋 butterfly, 🐢 turtle, 🐍 snake, 🐙 octopus, 🐬 dolphin, 🐳 whale, 🦀 crab, 🌵 cactus, 🌲 tree, 🌻 sunflower, 🍁 leaf, 🍄 mushroom, 🌙 moon | ⭐ star, ☀️ sun, 🌈 rainbow, ❄️ snowflake, 🔥 fire, 💧 droplet, 🍎 apple, 🍌 banana, 🍇 grapes, 🍉 watermelon, 🥭 mango, 🍋 lemon, 🥕 carrot, 🌽 corn, 🍜 noodles, 🍕 pizza | 🎂 cake, ☕ coffee, ⚽ football, 🎸 guitar, 🥁 drum, 🎈 balloon, 🎁 gift, 🔑 key, 🔒 lock, ⏰ clock, 💡 light bulb, 📚 books, ✂️ scissors, 🚲 bicycle, 🛵 scooter, 🚀 rocket |

Emoji with a variation selector (☀️ ❄️ ✂️) include `U+FE0F`. The names are localised in the UI.

**QR payloads** are `0x02 (format) ‖ type ‖ enc(object)`, base64url without padding, in a URI:

| Type   | URI                     | Object                                                                                           |
| ------ | ----------------------- | ------------------------------------------------------------------------------------------------ |
| `0x01` | `moneta://link/<b64>`   | `{ server_name, user_id (optional), eph_pub_new, secret (16 bytes) }`                            |
| `0x02` | `moneta://verify/<b64>` | `{ transaction_id, user_id, server_name, umk_pub, other_umk_pub (optional), secret (16 bytes) }` |

Verify QR: the scanner checks `umk_pub` against what it holds for `user_id` and, when present,
that `other_umk_pub` is its own UMK; it then returns `secret` over the to-device inbox under
`transaction_id`. The displayer marks the scanner verified only if `other_umk_pub` was present and
the secret matches; without it the verification is one-way (the scanner verifies the displayer).

## Test vectors

- `packages/crypto/test/vectors.json` (v1) stays **immutable** while the v1 code exists. Phase 1b
  retires it together with the v1 code — no user data exists.
- `packages/crypto/test/vectors-v2.json` is created in Phase 1b and is **immutable from the end of
  Phase 1b**. A failing vector means a breaking change for existing user data — stop and report.
- Keep the frozen UUIDv7 device IDs. These vectors exercise codecs and signature checks.
  [Device ID admission](#device-id) is separate. The implementation ticket adds separate
  known-answer vectors for derivation.
- `vectors-v2.json` includes records and stubs with `format = 1` in `signed` and `record_hash`,
  a record with an unknown `format` (`newer_format`) and a record whose next version has a lower
  `format` (accepted, ordered by LWW).

## Review

At the end of Phase 1b this document goes to an external **design** review; the crypto code gets a
third-party audit in Phase 10.
