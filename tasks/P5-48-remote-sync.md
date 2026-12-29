---
id: P5-48
title: Bind authenticated sync, spaces and directory calls
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-18, P5-19, P5-46, P2b-13, P5-12, P5-86, P1b-46]
allowed_paths:
  - packages/sync-core/src/client/remote-sync.ts
  - packages/sync-core/test/remote-sync.test.ts
  - packages/sync-core/test/e2e/remote-sync.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/remote-sync.test.ts && test -s packages/sync-core/test/e2e/remote-sync.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/remote-sync.test.ts test/e2e/remote-sync.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 540
roadmap: []
claimed_by: codex
branch: task/P5-48-remote-sync
attempts: 3
---

## Goal

Bind authenticated sync, spaces and directory calls.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5 and Phase 5′
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `docs/sync-protocol.md` § Push and Push result
- `docs/client-api.md` § Keys and Devices
- `docs/client-api.md` § Spaces, Users and Contacts
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-18`, `P5-19`, `P5-46`, `P2b-13` before starting.

## Requirements

1. Adapt the P5-46 request client to the engine transport and directory ports.
2. Use registered sync and messages endpoints, list user spaces, obtain signed key data with schema byte conversion and compare member hints.
3. Treat missing indexes as hints only.
4. Never grant membership or discard verified data from a listing.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
8. Pin each space's `kind` in the `TrustStore` when first seen (a kind the client created is pinned by its creator first). A later different served value emits `space_kind_changed` and the pinned kind stays in use.
9. Author discovery for `AuthorLookup.fetch(deviceId)`: look in the directory of the own user, then of the users named by the
   `epoch` records seen in this space (`epochMemberHints` of P1b-46, on the pulled pages and the mirror), then of the listed members.
   Fetch each user at most once per pull and stop at the first certificate for that device that passes the directory trust checks.
   With none, return `undefined`, so the record is `unknown_device`.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] A contract double exercises forward, backward, push, directory omission, server-added member, unknown certificate fetch and a stale space index.
- [x] A fresh reader verifies a record of a user who left the space and is missing from the member index.
- [x] A forged `epoch` record that names strangers causes at most one directory call per named user, adds no member and accepts no
      record.
- [x] Invalid siblings do not stall the next page.
- [x] After a restart a listing that flips `ledger` to `chat` warns once per change and records are still judged as `ledger`.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-48-remote-sync.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Questions (all decided, see Decisions)

**Unknown author certificate discovery.** Which user directory must the adapter query when
`AuthorLookup.fetch(deviceId)` receives an unseen device on a fresh reader? The envelope and
stub name only the device. The registered `keys.directory` endpoint takes a known local user ID,
and `devices.list` lists the caller's devices. The current `spaces.members` index may omit a
departed author whose signed history must still be replayed. A fresh client may lack that
author's pin, certificate and membership history.

- (A) Rule: "For an unknown device, search the directories of the own user, locally known
  historical users and the current space-member hints once per lookup attempt. Accept only a
  certificate matching the device ID under the applicable directory trust checks. If no candidate
  supplies it, classify the record as unknown_device. A fresh client's missing historical author
  remains unavailable until a candidate is independently learned." This uses the existing
  registry but can leave legitimate history unavailable even on an honest server.
- (B) Rule: "Provide a registered author-directory lookup by device ID, returning the signed
  directory evidence needed for the same user/server pin, certificate and revocation checks.
  Treat the mapping as a hint and accept an author only after the certificate and record
  verification pipeline succeeds. The lookup must cover historical authors, subject to the
  defined access policy." This requires a separate spec, protocol and server ticket before
  P5-48 can use it (INVARIANT #24).

The choice affects the verification/replay contract for fresh devices and cannot be made
as a routine transport detail.

## Decisions

**Unknown author: discovery from the `epoch` records (2026-12-26, approved by the human).** Neither option as written. Every
`epoch` record names all members of its epoch and anyone can read it (`K_pub`), so a fresh reader learns the users who left too,
without a new endpoint. The names are hints: certificate, UMK trust, signature and membership are checked as always. An `epoch`
record that admits a user has a lower `seq` than that user's records, so a forward pull sees it first. Users of another server
stay `unknown_device` until a federated directory exists.

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 1)

Orchestrator decision: client-side kind pin. A lie at first sight stays EC-127.

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P5-46 executor: `RequestError` keeps `code` and `retryable`, not the raw reply. A push answer without
`seq` arrives as `invalid_response`, so this ticket must turn that code into W12.

### 2026-12-26 — Executor

Blocked on unknown-author discovery. P5-10's `AuthorLookup` takes only `deviceId`;
`docs/client-verification.md` Record pipeline requires one certificate fetch before
`unknown_device`. Checked the registered `keys.directory` and `devices.list` contracts,
and `docs/client-api.md` Keys, Devices and Spaces. No registered directory lookup
accepts the author device ID. Signed membership is itself subject to author verification.
A fresh reader of history cannot derive the missing user's identity from an encrypted
record or from an index which has already removed that user. This is a verification
and history-availability decision under INVARIANTS #12, #24 and #27. The options
above need a planner decision before implementation.

Read AGENTS.md, docs/ai-workflow.md Session protocol, tasks/README.md, ROADMAP Phase 5
and 5′, docs/sync-protocol.md Cursor, Listing spaces, Before genesis, Pull, Record
entries, Push and Push result, docs/client-api.md Devices, Keys, Users, Contacts,
Spaces and Sync and messages, docs/client-verification.md Record pipeline and
Warning catalogue, and docs/crypto-spec.md Genesis. Read both package entry points
and the P5-18, P5-19, P5-46, P2b-13 contracts and Logs, plus P5-10 and P5-28.
Checked request.ts, wire-pages.ts, directory.ts, authorship.ts, trust-store.ts,
warnings.ts, the v1 engine stub and the protocol registry. P5-28's v2 pull
transport is still a planned contract. The planner's existing decisions on kind
pinning and invalid push responses are recorded and do not resolve author discovery.

No source or test changes; no full gate attempt while blocked on the verification
contract. The scope-only gate against develop passed. Acceptance remains pending.

### 2026-12-26 — Claude Opus 5.6 — Orchestrator (approved by the human)

Decided author discovery and added requirement 9. Waits for P1b-46, then runs: `todo` with `depends_on` updated.

### 2026-12-29 — Codex — Executor (blocked on diff size)

Bound the request client to page and batch codecs, directory merge and replay's W4 hints.
Call beginPull once per pull, pass its lookup, serverMembers and spaceKind to applyEntries.
Creators pin before pushing. Kind diagnostics deduplicate per adapter, pins survive restart.
Local discovery shares requests and caps distinct users at MAX_PULL_LIMIT per pull (EC-347).
Tests cover omitted certificates, a departed writer, forged hints, restart and pagination.
Mutated W12, directory caching and kind warning deduplication. Tests failed, then restored.
The develop diff includes 80 lines of earlier ticket changes before this work. Source and
tests alone use 400 lines. Request a planner split or a 520-line limit to retain the tests.
The sandbox check passed 870 sync-core tests, with two unrelated web socket cases skipped.
No full socket gate or commit. Scope fails only on size.

### 2026-12-29 — Claude Opus 5.6 — Review: APPROVE

Certificates come only from `mergeDirectory`, so each was admitted under a pinned key; hints name users to ask and nothing else.
`max_diff_lines` 400 -> 540: the source is 154 lines, 80 lines are the earlier discussion, the rest is tests.
For P5-58: `lookup.held` knows only authors fetched since `beginPull`. The offline re-evaluation of P5-90 asks `held` alone, so the
session must also serve the stored certificates there, or a rebuild without network verifies nothing.
Edge case: forged `epoch` records can fill the cap of 500 names; the real author then stays `unknown_device` (W3) in that pull.
