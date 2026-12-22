---
id: P2b-04
title: Spec the JSON forms of records, payloads, wire entries and discovery
phase: 2b
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/sync-protocol.md
  - docs/identity-and-auth.md
  - docs/client-verification.md
  - docs/configuration.md
  - tasks/P2b-04-spec-payload-wire-forms.md
  - tasks/EDGE-CASES.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/sync-protocol.md
  - docs/identity-and-auth.md
  - docs/client-verification.md
  - docs/configuration.md
verify:
  - grep -q '^### JSON forms' docs/crypto-spec.md
  - grep -q '^### Record kinds' docs/crypto-spec.md
  - grep -q '^### Wallet payloads' docs/spaces.md
  - grep -q '^### Record entries' docs/sync-protocol.md
  - grep -q '^### Push result' docs/sync-protocol.md
  - grep -q '^## Errors' docs/sync-protocol.md
  - grep -q '^### Discovery document' docs/identity-and-auth.md
  - pnpm format:check
max_diff_lines: 480
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P2b-04-spec-payload-wire-forms
attempts: 0
---

## Goal

Every Phase 2b schema can be written without guessing: the spec says, field by field, the JSON
form of the decrypted `inner` record and of every record kind, of a pull/push wire entry, of the
error body and of the discovery document. Today these are either missing or inconsistent
(see the gap list below), and the Zod tickets P2b-06 … P2b-10 depend on them.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #1, #4, #5, #6, #7, #10, #20, #24, #27; Code conventions (Zod, strict)
- `docs/crypto-spec.md` § Records, § Integrity against a withholding server (rules 2, 4, 6, 7),
  § Envelope, § Record format, § Keyring and epochs (record kinds table), § Files, § Recovery,
  § Encodings (Field types, Composition, Signed objects)
- `docs/spaces.md` § Spaces, § Wallets, § History visibility
- `docs/sync-protocol.md` § Pull, § Push, § Deletion
- `docs/identity-and-auth.md` § Discovery and self-hosting
- `docs/configuration.md` § `server` (`discovery_extra`), § `registration`, § `terms`,
  § `limits` (`max_record_size`, `max_records_per_push`, `max_pull_page`)
- `docs/client-verification.md` § Record pipeline (step 1)
- `tasks/EDGE-CASES.md` EC-60, EC-100 … EC-103
- `packages/crypto/src/records.ts` (`validInner`), `keyring.ts` (`parseKeyringPayload`),
  `history.ts` (snapshot / adjustment types), `files.ts` — the code already written against the
  spec; the JSON forms must not contradict it without saying so

## Gaps this ticket closes

1. No JSON form for signed objects (device cert, revocation, …) or for byte fields in JSON.
2. `inner` encoding of `seen` / `keyringHead`, and what `payload` a deletion carries, are unstated.
3. No list of record kinds per space kind; `checkpoint` and personal-space kinds have no payload.
4. Whether `schema_version` is per kind or one number for the payload set is unstated.
5. EC-60 (attachment nonces), EC-102 (`at` of an adjustment), EC-103 (currency format), the
   `opening_snapshot` `config` shape, and `occurredAt` in seconds while every other time is ms.
6. `sync-protocol.md` pull example lacks `version`, `devSeq`, `prevHash`, `spaceId`; says
   "base64" (crypto-spec uses base64url); no stub shape; no push result shape; no deletion hint,
   although `deleted_at` is "set from the push"; no error body.
7. A pull page validated as a whole would let one malformed entry stall sync (INVARIANT #27).
8. The discovery example mixes `server_name` / `api_base` with `requiresToken`; `server_key`
   encoding, `captcha`, `terms` and `discovery_extra` keys are unspecified.

## Requirements

Write the recommended rule of each item below. An item's alternative is written instead only
when the human or the reviewer asks for it in writing (ticket Log or review entry), or when an
autonomous decision (`docs/ai-workflow.md`) chose it and is logged here.

### `docs/crypto-spec.md`

1. New `### JSON forms` under § Encodings, after § Composition:
   - field names are the spec names in camelCase (`server_name` → `serverName`);
   - `text`, `uuid`, `user_id`, `server_name`, `enum` → JSON string in canonical form;
   - `uint`, `time` → JSON integer 0 … 2⁵³ − 1, narrowed where a field says so (`version`
     1 … 2³¹ − 1, `format` and `schema_version` 1 … 32767, `epoch` 0 … 2³¹ − 1);
   - bytes (`key`, `hash`, `ed25519`, `x25519`, `p256`, `es256`, nonces, ciphertexts, stored
     blobs) → base64url without padding, canonical (re-encoding the decoded bytes gives the same
     string), with the exact length where the type fixes one;
   - an optional field is an absent key, never `null`, unless the field says `null`;
   - every object inside a ciphertext or a signed object is closed: unknown keys are rejected.
2. One JSON shape for the six signed objects of § Signed objects, recommended
   `{ "object": <JSON form>, "signature": "<b64url>" }`, and for `umk_rotation`
   `{ "object": …, "signatures": { "old": …, "new": … } }`. Name the form of `backup_blob`
   (base64url of the stored blob, 113 bytes for format `0x02`) and of the escrow cloud value
   (`{ v: 2, saltE, escrowBlob }`, 16 and 57 bytes).
3. In § Records, state the `inner` JSON: `seen` is an object keyed by canonical `device_id`, values
   `uint` ≥ 1, no count cap beyond what fits in `limits.max_record_size` once padded (which
   devices it lists under membership churn is P2b-05a Q7); `keyringHead` is
   `{ recordId, version, hash }`
   (`hash` 32 bytes) or `null`. **Deletion payload:** recommended `payload` is `null` exactly when
   `deleted` is `true` (a deletion re-encrypts nothing of the old content under newer keys).
   Alternative: keep the last payload. Note that `packages/crypto` `validInner` accepts both today
   and that P2b-06 enforces the chosen rule at the Zod layer.
4. New `### Record kinds` (under § Records): a table of every record kind — `kind` value, space
   kinds it may appear in, key class (`EK` / `HK` / `K_pub`), and where its payload is defined:
   `transaction`, `category`, `wallet_meta`, `budget`, `opening_snapshot`, `balance_adjustment`
   (ledger); `message` (chat); `contact`, `cross_sign`, `device_revocation`, `umk_rotation`
   (personal). Recommended: `umk_rotation` is written to the personal space as well as published
   in the key directory, like `device_revocation`, so the user's own devices get it with record
   integrity accounting (`dev_seq`, `prev_hash`). Alternative: key directory only;
   `checkpoint` (every space); `membership`, `epoch`, `key_share`, `member_list` (every space).
   Chat edits and reactions are named as Phase 8 additions, not v1 kinds (INVARIANT #24).
5. `checkpoint` payload: `{ kind: "checkpoint", floors: { <device_id>: <dev_seq ≥ 1> } }`, no
   count cap beyond `limits.max_record_size` (as `seen`); `seen` and `keyringHead` stay in `inner`
   (rules 6 and 7 of § Integrity).
6. Personal-space payloads `cross_sign`, `device_revocation` and `umk_rotation`:
   `{ kind, …signed object JSON }` per item 2.
7. `schema_version`: recommended one number for the whole payload set, starting at 1 for the v2
   set (no v1 data exists); `migrate` steps the whole set. Alternative: one number per kind.
8. § Files (EC-60): recommended `encFile` is stored as `nonce (24) ‖ ciphertext` (its version is
   the referencing record's `format`, per the § Composition marker table), and the payload's
   `wrappedFileKey` is base64url of `nonce (24) ‖ ciphertext (48)` = 72 bytes. Attachment JSON:
   `{ id, mimeType, size, wrappedFileKey }` (`id` = media object id, `size` = plaintext bytes).
   Alternative: separate `fileNonce` / `wrapNonce` fields.

### `docs/spaces.md`

9. New `### Wallet payloads` under § Wallets, defining every ledger payload in JSON form:
   - currency is `^[A-Z]{3}$` in every payload (EC-103, matching `history.ts`);
   - every time inside a payload is a `time` in ms: `occurredAt` moves from seconds to ms,
     matching `sentAt` and § Field types;
   - `transaction`, `category`, `wallet_meta`, `budget` as today, with the attachment of item 8;
   - `opening_snapshot`: `kind`, `balances` (list of `{ currency, amount }`, currencies unique)
     and `config` = `{ walletMeta, categories, budgets }`, where a category is
     `{ recordId, name, icon?, color? }` and a budget is
     `{ recordId, categoryId?, amount, currency, period }`; caps on list lengths stated;
   - `balance_adjustment`: `{ kind, currency, delta, at }`, `delta` a non-zero safe integer, `at`
     the author's time of the edit, never the edited record's `occurredAt` (EC-102: that would
     reveal a pre-join date to a from-join member).

### `docs/sync-protocol.md`

10. New `### Record entries` under § Pull: a **row entry** carries exactly the `records` columns of
    crypto-spec § Envelope in camelCase (`spaceId` included); a **stub entry** exactly the
    `record_stubs` columns; told apart by key set (`ciphertext` vs `ciphertextHash`), so the
    entries stay 1-to-1 with the tables. Encodings per item 1; `updatedAt`, `deletedAt`,
    `supersededAt` are RFC 3339 UTC strings with milliseconds (hints only); `ciphertext` length
    is 16 + 256·k, k ≥ 1. Replace the example accordingly.
11. Page parsing (also in `client-verification.md` step 1): the page (`records`, `nextSeq`,
    `hasMore`) is parsed first, then each entry on its own; an entry that fails its schema, or
    whose `spaceId` differs from the requested space, is a `malformed` rejection and the cursor
    still advances to `nextSeq`.
12. § Push: a push record is a row entry without `seq`, `updatedAt`, `deletedAt`, plus
    `deleted: boolean` — the purge hint from which the server sets `deleted_at` (clients never
    trust it, INVARIANT #10). Protocol ceilings: `MAX_PULL_LIMIT = 500` (pull `limit`) and
    `MAX_PUSH_RECORDS = 500` (records per batch); `limits.max_pull_page` and
    `limits.max_records_per_push` in configuration.md may lower them, never exceed them (say so
    in configuration.md § `limits`).
13. New `### Push result`: one outcome per pushed record — stored as row, stored as stub, refused
    and stored as stub (with its `seq` and the reason), refused (reason) — plus the whole-batch
    retryable refusal for an `epoch` record with an unknown `format`.
14. New `## Errors`, for every client API endpoint: the body is `{ "error": … }` holding `code`,
    `message` and `retryable`, sent with the HTTP status; `Retry-After` on 429 / 503; the generic
    codes (`malformed_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `rate_limited`,
    `unknown_format`, `disabled`). v1 request bodies are closed (the server rejects unknown
    keys); record entries are closed (they are the server tables, INVARIANT #1). Whether other
    response bodies are closed is P2b-05a Q6 — do not decide it here.

### `docs/identity-and-auth.md`

15. New `### Discovery document`: camelCase keys (`serverName`, `apiBase`, `versions`,
    `capabilities`, `registration { enabled, requiresToken, requiresEmailVerification, captcha }`,
    `terms { required, documents: [{ name, url }] }`, `serverKey`); `serverKey` =
    `ed25519:` + base64url (32 bytes); `versions` entries `v<N>`; a capabilities registry table
    (`sso.google`, `sso.apple`, `chat`, `history.from_join`) with "clients ignore unknown
    capabilities"; the top level is open (keys from `discovery_extra` are ignored by clients);
    `apiBase` is `https://`. Update the example.

### Tickets

16. `tasks/EDGE-CASES.md`: set EC-60, EC-102 and the currency half of EC-103 to
    `fixed P2b-04 (spec)`; add an entry: an edit to a pre-join config record (`category`,
    `budget`, `wallet_meta`) goes under `HK` by `editKeyClass`, so a from-join member never sees
    a rename of a category copied into its snapshot — status open, spec decision before Phase 7.
    Add a second entry: the plaintext push hint `deleted` (item 12) and the signed
    `inner.deleted` can disagree — a lying client sets `deleted: true` on a live record (the
    server purges a row other members still need after 90 days; a fresh client then sees a W5
    gap) or `false` on a deletion (never purged); clients never trust `deleted_at` (INVARIANT
    #10), so no wrong data is shown. Proposed fix: readers compare a returned `deletedAt` with
    `inner.deleted` and badge a mismatch naming the author device. Status open.
    EC-67's spec half (what a deletion's payload holds) is closed by item 3: set it to
    `fixed P2b-04 (spec)` for that half. EC-100 and EC-101 stay open (balance logic, Phase 5).

## Acceptance criteria

- [x] Every item's recommended rule is written in the named file; an alternative only with the
      written request or logged autonomous decision that chose it
- [x] Nothing contradicts `vectors-v2.json` or INVARIANTS #1, #4, #5, #8; no new byte encoding
- [x] Every new rule that is a security check says what the client shows when it fails
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-04-spec-payload-wire-forms.md` passes
- [ ] Human (or, per `docs/ai-workflow.md`, a different-vendor reviewer) approves

## Out of scope

- The client-API decisions and catalogue (P2b-05a, P2b-05b, P2b-05c), any code, `packages/*`.
- EC-100 / EC-101 (snapshot cut, several snapshots): balance logic for Phase 5.

## Open questions

_None_ — each item carries a recommendation; disagreements are settled in review or with
`docs/ai-workflow.md` § Autonomous decisions.

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Gaps found while planning the 2b schema tickets.

### 2026-12-22 — Claude Opus 5.5 — Planner (review round 1)

Plan review findings applied: no count cap on `seen` / `floors` (F2; churn question moved to
P2b-05a Q7); `umk_rotation` recommendation (F5); alternatives only on a written request or a
logged autonomous decision (F5); protocol ceilings (F8); response strictness moved to P2b-05a Q6;
EC-67 spec half closed here.

Review round 2 (N5): the edge case below is now item 16's second entry, added by the executor.

Candidate edge case (F7): the plaintext push
hint `deleted` and the signed `inner.deleted` can disagree. A client that lies sets
`deleted: true` on a live record (the server purges a row other members still need after 90
days) or `false` on a deletion (never purged). Clients never trust `deleted_at` (INVARIANT #10),
so no wrong data is shown; the cost is an early purge of a live record (W5 gap after the purge
for a fresh client) or a kept tombstone. Proposed: readers compare the hint, when the server
returns `deletedAt`, with `inner.deleted` and badge a mismatch naming the author device.

### 2026-12-22 — Claude Opus 5.5 — Executor

Wrote the recommended rule of items 1–16; no alternative taken. Gate passed on attempt 1.

Readings I made where the ticket left a detail open (reviewer, please check):

- `checkpoint` is always under `EK` (every member, from-join included, needs it for accounting),
  even when the device's checkpoint record predates a from-join member.
- `dev_seq` and `seq` ≥ 1 in JSON, but a revocation cutoff may be 0 (vectors-v2 has one).
- Push result: `results[i]` answers `records[i]`; outcomes `row`, `stub`, `refused_stub`,
  `refused`; `reason` is an error code. `unknown_format` is HTTP 422; a pull page that fails its
  own schema is retried, then W5.
- Discovery: `captcha` = `{ provider, siteKey? }`; `discovery_extra` cannot override defined keys.
- `opening_snapshot` caps: 100 balances, 200 categories, 100 budgets; the inviter refuses a
  from-join invite past a cap or `max_record_size`. `walletMeta` is absent when none exists.
  Payload text lengths count UTF-16 code units (as Zod `max`).
- Attachment `id` is a `uuid`. The `contact` payload (P2b-02 code) is now written in
  identity-and-auth § Contacts so the Record kinds table can point at it.
- EDGE-CASES: the 16-character status cells cannot hold `fixed P2b-04 (spec)` without re-padding the
  whole table (≈ 180 diff lines), so EC-60 / EC-102 read `fixed P2b-04` with "Fixed in the spec
  by P2b-04" in the row; EC-67 / EC-103 note their fixed half and stay `open`. Added EC-121, EC-122
  (item 16) and EC-123 (unknown `schema_version` is `bad_payload`, not re-read after an upgrade),
  EC-124 (malformed entry without a parseable `seq` has no `records_rejected` key).
- vectors-v2.json `records.inners` carry placeholder payloads without `kind`; they test the crypto
  layer only (`validInner`) and are not payloads of the v2 set, so nothing there contradicts the
  vectors. `fileKeyWrap` stores nonce and ciphertext apart; the 72-byte JSON form is their
  concatenation, the same bytes.
