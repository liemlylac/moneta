# Sync protocol (v2)

Offline-first. People enter an expense in a parking garage with no signal — that is the primary use
case, not the edge case.

Status: **v2 target**, adopted 2026-12-09 ([`archive/sync-protocol-v1.md`](archive/sync-protocol-v1.md)
is v1). Endpoint shapes below are normative in meaning; their exact DTOs live in `packages/protocol`
and `spec/` (Phase 2b). Record format: [`crypto-spec.md`](crypto-spec.md#records).

## Cursor

Each space has a monotonically increasing `seq`, assigned by the server on write and allocated
atomically per space (no global sequence). The client stores `last_seq` per space.

## Listing spaces

```http
GET /_moneta/client/v1/spaces            (generic role)
```

Reads the caller's `user_spaces` index: `{ spaceId, kind, parentSpaceId?, homeServer, headSeq }`.
The index is updated through the outbox and may lag by milliseconds
([`server.md`](server.md#storage-ports)); access is always checked against the space's own
membership. `parentSpaceId` is only a hint for listing: a client takes the wallet → chat link from
the verified `linked_chat` record; the hint may also list candidate chats for the user to pick
([spaces.md](spaces.md#the-wallets-chat-linked_chat), rule 8).

### Before genesis

There is no create call. A space exists on the server when its first accepted genesis push creates
it, by an insert-if-absent in the space's partition
([`server.md`](server.md#storage-ports)); the push goes to `sync/*` or `messages/*` by the kind the
client picked, and `kind` and `parentSpaceId` (optional) travel as query parameters of that push
(`?kind=…&parentSpaceId=…`), read only for a push whose batch holds the genesis transition
(`parentSpaceId` is only a [listing hint](#listing-spaces)). Until
that push, no row, `user_spaces` entry or `seq` exists, so a client never lists a space it has not
yet created, and a second genesis for a known space loses like any competitor at epoch 0 (refused,
[§ Push](#push)). A client whose genesis push got no answer retries the identical batch
(idempotent); once it succeeds, the space is listed. A query `kind` that does not match the role the
push went to is `malformed_request`.

## Pull

Ledger and personal spaces — forward, full (`sync` role):

```http
GET /_moneta/client/v1/sync/{spaceId}?since=<seq>&limit=500
```

Chat spaces — newest first with backward pagination, plus forward catch-up (`messages` role):

```http
GET /_moneta/client/v1/messages/{spaceId}?before=<seq>&limit=50
GET /_moneta/client/v1/messages/{spaceId}?since=<seq>&limit=500
```

```jsonc
{
  "records": [
    {
      "spaceId": "01938c2a-0000-7000-8000-0000000000e1",
      "recordId": "01938c2a-0000-7000-8000-0000000000d1",
      "seq": 1042,
      "epoch": 3,
      "schemaVersion": 1,
      "format": 1,
      "authorDeviceId": "01938c2a-0000-7000-8000-000000000001",
      "version": 2,
      "devSeq": 17,
      "prevHash": "<43 chars>",
      "nonce": "<32 chars>",
      "ciphertext": "<base64url, 16 + 256·k bytes>",
      "signature": "<86 chars>",
      "updatedAt": "2026-08-11T09:12:00.000Z",
      "deletedAt": null,
    },
    {
      "spaceId": "01938c2a-0000-7000-8000-0000000000e1",
      "recordId": "01938c2a-0000-7000-8000-0000000000d1",
      "version": 1,
      "seq": 1043,
      "epoch": 3,
      "schemaVersion": 1,
      "format": 1,
      "authorDeviceId": "01938c2a-0000-7000-8000-000000000002",
      "devSeq": 4,
      "prevHash": "<43 chars>",
      "nonce": "<32 chars>",
      "ciphertextHash": "<43 chars>",
      "signature": "<86 chars>",
      "supersededAt": "2026-08-11T09:13:00.000Z",
    },
  ],
  "nextSeq": 1043,
  "hasMore": false,
}
```

The client runs each record through the pipeline in
[`client-verification.md`](client-verification.md#record-pipeline): a record whose author,
signature and ordering check out enters `records_enc` (as `verified`, `pending_key`, `hidden` or
`newer_format`, [crypto-spec § Record format](crypto-spec.md#record-format)),
any other goes to `records_rejected` with its reason, and only `verified` records reach the derived
tables. A failure never replaces a verified row. `last_seq` advances past every record in the page,
rejected ones included, so one bad record cannot stall sync; rejected records raise a warning
instead.

Protocol ceilings: `MAX_PULL_LIMIT = 500` (pull `limit`) and `MAX_PUSH_RECORDS = 500` (records per
push). `limits.max_pull_page` and `limits.max_records_per_push` may lower them, never exceed them.

### Record entries

- A **row entry** carries exactly the `records` columns of
  [crypto-spec § Envelope](crypto-spec.md#envelope--exactly-this-much-is-visible-to-the-server) in
  camelCase, `spaceId` included; a **stub entry**
  ([crypto-spec § Integrity](crypto-spec.md#integrity-against-a-withholding-server) rule 2) exactly
  the `record_stubs` columns. They are told apart by key set (`ciphertext` versus
  `ciphertextHash`), so entries stay 1-to-1 with the tables, and come in one `seq` order.
- Encodings per [crypto-spec § JSON forms](crypto-spec.md#json-forms). `updatedAt`, `deletedAt`
  (or `null`) and `supersededAt` are RFC 3339 UTC strings with milliseconds, hints only.
  `ciphertext` is 16 + 256·k bytes, k ≥ 1.
- **Page parsing.** The page (`records` a list, `nextSeq`, `hasMore`) is parsed first, then each
  entry on its own. An entry that fails its schema, or whose `spaceId` differs from the requested
  space, is a `malformed` rejection (W3) and the cursor still advances to `nextSeq`. A page that
  fails its own schema is retried, then W5 after a full resync.

## Push

```http
POST /_moneta/client/v1/sync/{spaceId}/batch        (ledger, personal)
POST /_moneta/client/v1/messages/{spaceId}/batch    (chat)
{ "records": [ /* row entries without seq, updatedAt, deletedAt; plus "deleted": boolean */ ] }
```

- A push record is a row entry without `seq`, `updatedAt` and `deletedAt`, plus `deleted` (boolean):
  the purge hint from which the server sets `deleted_at`. Clients never trust it (INVARIANT #10).
  Its `spaceId` must equal the path's.
- `record_id` is a client-generated **UUIDv7**; with the space id it is the key, so push is
  idempotent. Retrying an identical record (same `nonce`) returns its existing `seq` and writes
  nothing. Every accepted copy of a record gets a `seq`; the row is the [LWW](#conflicts) maximum
  and every other copy a stub, returned by pull. A different record under a stored
  `(record_id, version)` is refused only when that version is 1 or the stored copy is from the same
  device; so is any `version` > 1 of a record accepted in a transition batch.
- The server checks: the caller's device is valid and not revoked (DPoP), the user is a member of the
  space with write rights, and — as defence in depth only — the record signature against the device
  key. Clients remain the real verifier and give these checks no weight.
- A push the server refuses stays in `records_enc` with `dirty = 1` and is shown as "not sent"
  (W12); the client never assumes a refused write reached other members. When the epoch or
  transition rules below refuse a well-signed record from a non-revoked device of a user in the
  tip's `sealed`, the server stores it as a stub only
  ([crypto-spec § Integrity](crypto-spec.md#integrity-against-a-withholding-server) rule 2): it gets
  its own `seq`, given in the answer with the refusal (a retry gets the same answer, below), never
  becomes the row and never counts for the tip, the current epoch or `space_members`. The author
  retries
  until the record is stored as a row or a stub, never re-pushes it after that, and always writes
  its next version (crypto-spec rule 8), under the newest epoch it applied: an ordinary record is
  redone under the same `record_id` at the next version (or deleted, signed), once after the
  refusal, then at most once per newly applied epoch, else it holds W12; each record of a refused
  transition is withdrawn by a signed `version` 2 deletion
  ([crypto-spec § Keyring and epochs](crypto-spec.md#keyring-and-epochs)), which the server
  accepts as an ordinary record. Until then readers see the stub on top (the LWW winner at its
  record's highest held version, crypto-spec rule 3) and show W5 naming the author's device; a
  reader that holds a withdrawn record as a row changes nothing and shows W22.
- With a refused stub the server writes a `push_refusals` row
  ([crypto-spec § Envelope](crypto-spec.md#envelope--exactly-this-much-is-visible-to-the-server)). A
  retry of a copy that has such a row answers `refused_stub` with its stored `reason`. A retry of a
  copy without one answers `row` or `stub`, by its current state.
- The server refuses a transition batch whose `epoch` record has a `format` it does not know with a
  retryable error and keeps no stub ([crypto-spec § Record format](crypto-spec.md#record-format)).
  The author retries the same push unchanged until the server is upgraded; this is not a W12 redo.
- The server allocates a `seq` range for the batch atomically in the space and returns the
  [push result](#push-result), then publishes `seq { spaceId, seq }` for the realtime socket.
- Push of a record whose `epoch` is not the space's current epoch is rejected, except for a
  transition pushed in one batch with its `epoch` record. The **tip** is the accepted transition
  with the highest epoch, the lowest `seq` among equal epochs (the one an honest server's clients
  apply); the current epoch is the tip's epoch and `space_members` is the tip's `sealed`. The server
  accepts a transition (parent = its `keyringHead.hash`) only into the tip's epoch, as a competitor
  whose parent is the tip's parent, or into the tip's epoch + 1, whose parent is an accepted `epoch`
  record at the tip's epoch (not necessarily the tip); the author's user must be `admin` in the
  parent's `sealed` and in the tip's, the inner `epoch` must equal the envelope `epoch`, and
  `sealed` must be well formed (unique `(userId, serverName)`, 1–6 users, an admin, the author,
  `enc` 32 / `ct` 81 bytes); genesis only when the space has no epoch (a competitor at epoch 0 is
  refused). The current epoch therefore never goes down. The server reads `epoch` records only
  through `packages/crypto`, never logs them, and never decides for clients: they pick by lowest
  `seq`
  ([crypto-spec § Concurrent transitions](crypto-spec.md#concurrent-transitions)).
- A client whose transition is refused (W12) pulls, applies by that rule, and redoes its change,
  if its user is still an admin and the change still valid, on top of the newest epoch it applied:
  once after the refusal, then at most once per newly applied epoch (refused again with no new
  epoch, it holds W12). An admin
  client that, after a full resync, still sees W4 because the tip is a transition it skipped writes
  a rotation on top of the `epoch` record it applied when that record is the tip's parent (a
  competitor) or another record at the tip's epoch (into the tip's epoch + 1); otherwise it only
  pulls (W5) or holds W16, and W19 when a room admin's transition causes it.

### Push result

```jsonc
{ "results": [{ "recordId": "…", "outcome": "row", "seq": 1044 }] }
```

`results[i]` answers `records[i]`, with its `recordId`; any other length or `recordId` makes the
response malformed, and the client retries the push (idempotent). `outcome` is one of:

| `outcome`      | Meaning                                                              | Fields          |
| -------------- | -------------------------------------------------------------------- | --------------- |
| `row`          | Stored as the row                                                    | `seq`           |
| `stub`         | Accepted, stored as a stub (an LWW loser)                            | `seq`           |
| `refused_stub` | Refused by an epoch or transition rule and stored as a stub (rule 2) | `seq`, `reason` |
| `refused`      | Refused, nothing stored                                              | `reason`        |

`reason` is an [error code](#errors) (`conflict`, `forbidden`, `malformed_request`, or one the
endpoint catalogue adds); a client treats an unknown one as `refused`. A refusal is W12. The result
is a server assertion: the author's records stay subject to reader accounting, so a `seq` the
server never serves is a gap (W5). The whole batch is refused with the retryable `unknown_format`
error when its `epoch` record has a `format` the server does not know.

## Conflicts

The server cannot decrypt, so it **cannot merge**. Last-write-wins per record, decided by the
clients from inside the ciphertext:

- Order: `(version, author_device_id)` (both in the signed envelope) — higher `version` wins; on a
  tie the lower `author_device_id` wins (bytewise comparison of its canonical text), so every device
  reaches the same result. The server's `updated_at` is never
  used.
- A client never accepts a version lower than the highest it has seen for that record (rollback
  guard).
- `version` and `dev_seq` are signed envelope fields, the server keeps a stub for each copy other
  than the row, and a version _n_ is valid only as
  [crypto-spec § Integrity](crypto-spec.md#integrity-against-a-withholding-server) rule 3 allows
  (purge horizon included), so versions cannot be inflated and withheld records are detected.
- If a client pulls a version that loses to a version it holds, it re-pushes the winner unchanged, so
  the server converges.
- Transactions are nearly append-only, so conflicts are rare; the "A is editing this transaction"
  indicator ([`spaces.md`](spaces.md#presence-typing-and-composing)) warns before they happen. A CRDT
  is overkill.

## Deletion

A deletion is a signed, encrypted update with `deleted: true` (INVARIANT #10). The client hides the
record. The server's `deleted_at` is set from the push's `deleted` hint but is only a **purge hint**: a background
task removes deleted rows after 90 days. A client whose `last_seq` for a space is older than the
purge horizon does a full resync of that space.

## Errors

Every client API endpoint answers an error with its HTTP status and the body
`{ "error": { "code", "message", "retryable" } }`: `code` a snake_case string, `message` human text
never parsed (and never holding keys, ciphertext or payloads, INVARIANT #3), `retryable` a boolean.
`Retry-After` comes with every 429 and 503.

| `code`              | Status | `retryable` | Meaning                                                     |
| ------------------- | ------ | ----------- | ----------------------------------------------------------- |
| `malformed_request` | 400    | false       | The request fails its schema                                |
| `unauthorized`      | 401    | false       | Missing or invalid access token or DPoP proof               |
| `forbidden`         | 403    | false       | Authenticated, not allowed (not a member, revoked, blocked) |
| `not_found`         | 404    | false       | No such resource for this caller                            |
| `conflict`          | 409    | false       | The request clashes with stored state                       |
| `unknown_format`    | 422    | true        | An `epoch` record's `format` is newer than the server knows |
| `rate_limited`      | 429    | true        | A rate limit was hit                                        |
| `disabled`          | 503    | true        | The server is in maintenance (`server.disabled`)            |

- Endpoints may add codes (P2b-05b, P2b-05c); a client handles an unknown code by its status.
- v1 request bodies are closed: the server rejects unknown keys (`malformed_request`). Record
  entries are closed: they are the server tables (INVARIANT #1).

### Response bodies

Other v1 response bodies are open: a client parses them with a schema that strips unknown keys,
acts only on the fields the spec declares (INVARIANT #27) and never persists or forwards an unknown
key. A server may therefore add a response field without breaking installed clients. Every object
inside a ciphertext or a signed object stays closed
([crypto-spec § JSON forms](crypto-spec.md#json-forms)); so do record entries. An error body
(`error.code`, `message`, `retryable`) is parsed the same way.

## Realtime

One WebSocket per device, served by the `realtime` role, for every space and every live signal. The
client gets a single-use 30-second ticket from `POST /_moneta/client/v1/realtime/ticket`
(`generic`, DPoP-authenticated), then connects with it.

| Direction | Message                                                           |
| --------- | ----------------------------------------------------------------- |
| server →  | `seq { spaceId, seq }` — the client pulls via `sync` / `messages` |
| server →  | `ephemeral { spaceId, fromUser, fromDevice, nonce, ciphertext }`  |
| server →  | `presence { userId, state, lastActive }`                          |
| server →  | `revoked {}` — this device was revoked; the socket closes         |
| client →  | `ephemeral.send { spaceId, nonce, ciphertext }`                   |
| client →  | `presence.set { state }` · `presence.subscribe { userIds }`       |
| both      | `ping` / `pong` every ~30 s                                       |

- **Never push record ciphertext over the socket** — it bloats the payload and creates a second path
  to get wrong. The socket only says "something changed"; the client pulls.
- The server authorises each space subscription against the membership index.
- Any `realtime` instance takes any socket. On reconnect the client re-subscribes and pulls from
  `last_seq`; nothing is lost. If `realtime` is down, clients poll pull.

## Client storage

D13. Two layers (INVARIANT #9), plus verification state.

```sql
-- Layer 1: a mirror of the server. The source of truth.
create table records_enc (
  space_id text not null,
  record_id text not null,
  seq integer,                 -- null until pushed
  epoch integer not null,
  schema_version integer not null,
  format integer not null,
  author_device_id text not null,
  version integer not null,
  dev_seq integer not null,
  prev_hash blob not null,
  nonce blob not null,
  ciphertext blob not null,
  signature blob not null,
  updated_at integer not null,
  deleted_at integer,
  dirty integer not null default 0,
  state text not null,         -- verified | pending_key | hidden | newer_format
  primary key (space_id, record_id)
);

-- Records that failed verification: never applied, kept 30 days for the warning and diagnostics.
create table records_rejected (
  space_id text not null,
  record_id text not null,
  seq integer not null,
  author_device_id text,
  reason text not null,        -- malformed | unknown_device | revoked_device | bad_signature | ...
  received_at integer not null,
  primary key (space_id, seq)
);

-- Rollback guard: the highest version accepted per record.
create table record_versions (
  space_id text not null,
  record_id text not null,
  version integer not null,
  author_device_id text not null,
  primary key (space_id, record_id)
);

-- Layer 2: derived. Droppable, rebuildable. Example for transactions.
create table tx (
  record_id text primary key,
  space_id text not null,
  amount integer not null,     -- smallest unit, NEVER real
  currency text not null,
  occurred_at integer not null,
  category_id text,
  note text
);
create index tx_space_date on tx (space_id, occurred_at);
create virtual table tx_fts using fts5(note, merchant, content='tx');
```

Further derived tables: `messages` (+ FTS), members and keyring state, balances per space.

- Every record is verified (signature → device cert → UMK → membership → AEAD) **before** anything
  reaches layer 2. Never write directly into layer 2; always go through `records_enc`. States,
  reasons and the warnings they raise: [`client-verification.md`](client-verification.md).
- Every report, chart, filter and search is ordinary SQL over layer 2 — as fast as an unencrypted app.
- `rebuildDerived(spaceId)` drops and rebuilds layer 2 from `records_enc`. Call it after a new epoch
  key arrives, after `migrate()` changes a payload schema, or whenever drift is suspected.
- The last trusted wallet → chat link survives a rebuild
  ([spaces.md § `linked_chat`](spaces.md#the-wallets-chat-linked_chat), rule 8): the client keeps the
  encrypted envelope of that verified version in a layer-1 table `held_links`, one row per
  `linked_chat` record, replaced or dropped only by a wallet admin's version. It is encrypted at rest
  like `records_enc` and decrypted only into memory or layer 2, so the web client persists only the
  ciphertext (INVARIANT #17).

| Client  | At rest                                                                                                                                                                                         |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mobile  | SQLite encrypted with SQLCipher (op-sqlite), DB key wrapped by the hardware `HWK`                                                                                                               |
| Desktop | SQLite encrypted with SQLCipher, key in the OS keychain                                                                                                                                         |
| Web     | `records_enc` and the **pickled** key store in IndexedDB/OPFS; layer 2 only in an in-memory SQLite, rebuilt at each session start from `records_enc` (no re-download). Logout wipes everything. |

The web client never persists decrypted data. Its honest limit, shown in the device list: script in
the same origin (XSS, a malicious build) can still use the keys while the tab is open; web is
security level `software`.

## First sync on a new device

50k transactions ≈ 15–20 MB of `records_enc`, plus verification and decryption time. Show a real
progress screen (downloading x/y, verifying x/y) instead of a spinner. Chat spaces load only their
newest page first.

## The offline queue

Operations made offline go into a durable queue (rows with `dirty = 1`), retried with exponential
backoff. Because push is idempotent, the queue does not need to be exactly right — just retry. A
record created offline is encrypted under the epoch current at that time; if the space moved to a new
epoch meanwhile, the client re-encrypts it under the new epoch before pushing; one the server has
already stored as a stub is redone instead ([§ Push](#push)).
