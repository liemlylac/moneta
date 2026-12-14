# Open questions for the human

Questions that block tickets. Answer in chat (e.g. "Q3: B"). The answer is then written into the
spec or ticket it concerns, and the question is moved to **Answered** with the date. Each question
gives a recommendation; "OK" means accept it.

## Open

### Q1 — May Phase 1b run before the 1a spike is done? (process)

1a needs you with a real iPhone and Android. Only two 1b points depend on it: the ES256 signature
encoding (Q8) and the `DeviceKeyStore` contract (P1b-04). P1b-02 (`@noble` v2) is already done on its
branch, before 1a.

- **A (recommended):** yes. 1b spec work and pure-code tickets proceed; P1b-04 waits for the 1a
  report or uses Q8's default and is amended if 1a finds something.
- B: no. 1b waits for 1a; P1b-02 stays in review until then.

### Q2 — May the tier C 2b tickets (P2b-01 usernames, P2b-02 message/contact payloads) run now?

They are pure Zod schemas that touch no crypto and no server schema, but AGENTS.md says never skip a
phase. Without them the local models have no work (only P0-01/P0-02, both done).

- **A (recommended):** yes, as an exception for schema-only tickets that do not depend on 1b
  decisions. Set them to `todo`.
- B: no, wait for 1b.

### Q3 — How does a reader know whether a record is under `EK` or `HK`? (P1b-01)

Hidden edits of pre-join records use `HK`, which from-join members do not have.

- **A (recommended): trial decryption, no marker.** The reader tries `EK`, then `HK` if it holds it.
  The signature covers the ciphertext, so "signature valid but `EK` fails" can only mean "hidden from
  me" (or a member wrote garbage, which full-history members see). The server learns nothing.
  Cost: one extra AEAD attempt for hidden records.
- B: a plaintext `key_class` in the AAD. Simpler, but the server learns which records are hidden
  edits, i.e. when pre-join history was changed while a from-join member exists.

### Q4 — Device revocation proposal (`crypto-spec` § Device revocation)

- 4a. Accept the proposal (UMK-signed revocation; `retired` / `compromised`; compromised rotates
  UMK/UEK, issues a new recovery key, starts new epochs)? **Recommended: yes.**
- 4b. When a contact's UMK rotates with a valid signature from the old UMK, and there is only one
  rotation: **recommended:** a non-blocking "keys changed" notice, but the contact drops from
  _verified_ to _pinned_ until re-verified by SAS/QR. Two conflicting rotations, or one not signed by
  the old UMK: blocking warning.

### Q5 — Withholding detection proposal (`crypto-spec` § Integrity against a withholding server)

- 5a. Accept: `version` and `dev_seq` become plaintext signed envelope columns, server keeps ~200-byte
  stubs for superseded versions, `seen` + `keyringHead` inside every record, daily `checkpoint`
  records? **Recommended: yes.** This changes the server `records` table (INVARIANT #1 lists its
  columns): both new columns carry no financial meaning, and the server already sees the same facts
  (writes per device, replacements per record).
- 5b. `seen` cap: **recommended 64** most recently active devices per space.
- 5c. Stubs older than the 90-day purge horizon: **recommended:** any member device may write a
  signed `compaction` record giving, per device, the `dev_seq` floor below which gaps are accepted;
  a new device accepts gaps only below the newest compaction it holds.

### Q6 — Escrow PIN policy and Argon2id parameters

The server can test a PIN offline against its own OPAQUE record, so it can learn a 6-digit PIN.

- 6a. **Recommended:** the escrow screen defaults to a passphrase (user-chosen, ≥ 12 characters,
  or 4 generated words); digits allowed only at ≥ 8, with "do not reuse your phone or card PIN".
  Alternatives: B keep ≥ 6 digits with the warning only; C passphrase only.
- 6b. Argon2id for the PIN (and as the OPAQUE key-stretching function): **recommended m = 64 MiB,
  t = 3, p = 1** on every platform (native on mobile, WASM on web). Above the OWASP minimum; around
  0.5–1 s on a mid-range phone. Confirm or give other numbers.

### Q7 — HPKE implementation (P1b-06)

- **A (recommended):** compose RFC 9180 base mode from `@noble/*` inside `packages/crypto` (about
  150–200 lines of labelled HKDF and the KEM), checked against the official RFC 9180 test vectors.
  Reason: React Native has no WebCrypto `subtle`, which most HPKE libraries rely on, and INVARIANT
  #2 already routes everything through `@noble`.
- B: an existing HPKE library (e.g. the `@hpke/*` family). Less own code, but another dependency to
  audit and to check on React Native.

### Q8 — ES256 signature encoding

**Recommended:** raw `r || s`, 64 bytes, everywhere (as JWS/DPoP already require). Key stores that get
DER from the Secure Enclave or Android Keystore convert it. P1a-01 confirms or amends.

### Q9 — Canonical encoding inside `lp()`

**Recommended:** identifiers (UUIDs, `user_id`, `server_name`, `device_id`) as the UTF-8 bytes of their
canonical lowercase text form; integers (`epoch`, `version`, `dev_seq`, `schema_version`) as 8-byte
big-endian unsigned; keys and hashes as raw bytes; labels as UTF-8. Text is easier to reproduce in
other languages than mixed binary forms. "OK" lets P1b-01 write every encoding in this style.

### Q10 — May I edit the docs for `apps/cli`?

Phase 5′ adds `apps/cli` (headless client), but the Components table in `docs/architecture.md` and
the context in `AGENTS.md` do not list it. **Recommended:** yes, a one-line row in each.

### Q11 — Merging the finished tickets

Three tickets passed the gate and wait in `review` on their branches (nothing pushed):

| Ticket                           | Branch                           | Risk | Review rule            |
| -------------------------------- | -------------------------------- | ---- | ---------------------- |
| P0-01 vitest 5, uuid 14, Node 22 | `task/P0-01-deps-node22`         | low  | optional               |
| P0-02 `moneta.example.yaml`      | `task/P0-02-moneta-example-yaml` | low  | optional               |
| P1b-02 `@noble` v2               | `task/P1b-02-noble-v2-upgrade`   | high | different vendor + you |

Only you merge into `main` (`docs/ai-workflow.md`). **Recommended:** you let me merge P0-01 and
P0-02 into `main` now; P1b-02 waits for a Codex/Gemini review and your OK.

## Answered

_None yet._
