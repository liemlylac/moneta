---
id: P5-28
title: Drive isolated paginated sync and full resync
phase: 5
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-02, P5-18, P5-24, P5-25, P5-27, P5-19, P5-86]
allowed_paths:
  - packages/sync-core/src/sync/pull.ts
  - packages/sync-core/test/pull.test.ts
  - packages/sync-core/test/e2e/pull.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/pull.test.ts && test -s packages/sync-core/test/e2e/pull.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/pull.test.ts test/e2e/pull.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 780
roadmap: []
claimed_by: codex
branch: task/P5-28-pull
attempts: 0
---

## Goal

Drive isolated paginated sync and full resync.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5
- `docs/sync-protocol.md` § Cursor, Pull and Record entries
- `docs/sync-protocol.md` § First sync on a new device
- `docs/sync-protocol.md` § Client storage
- `docs/client-verification.md` § Warning catalogue
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-02`, `P5-18`, `P5-24`, `P5-25`, `P5-27` before starting.

## Requirements

1. Implement pullLoop with injected transport and clock.
2. Page ledger and personal forward, chat newest first then before with independent forward catch-up.
3. Commit cursor and outcomes atomically even for all-bad pages, publish derived work after commit and recover interrupted projection.
4. Detect non-progress.
5. Retry bad pages, request a bounded full pass on persistent gaps or a stale cursor, preserve dirty data and pins.
6. Emit progress from actual work.
7. Use an injected page decoder adapter so storage sees only parsed rows and entry-level errors.
8. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
9. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
10. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.
11. A full resync keeps `record_versions` and never touches the `TrustStore`.
12. After committing a personal-space page call `ingestPersonal` (P5-19) with its verified records; on restart re-run it for committed records not yet ingested.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Signed multi-page tests show malformed entries advance to nextSeq, malformed pages never advance, persistent damage raises W5, restart after interruption is safe, chat does not skip history and another space completes.
- [x] After a full resync a server serving an older version of a held record is still rejected, and held pins and revocations are still present.
- [x] A crash between mirror commit and ingest still yields the revocation in the store after restart.
- [x] Composed pipeline: with a revocation held in the `TrustStore`, a pulled, validly signed record above the cutoff is not applied to winners or derived state; one at the cutoff is.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-28-pull.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-22 — Claude — Planner (review round 1)

Edge case: `record_versions` across resync. Finding 3: personal records feed the trust store.

### 2026-12-22 — Claude — Planner (review round 2)

Edge case: revocation cutoff through the composed pipeline.

### 2026-12-23 — Claude Opus 5.6 — Planner

From the P5-25 executor: `maintainSpace` takes `pinnedRecordIds`, the records that replay evidence still needs.
Nothing computes them yet; the caller that runs maintenance does.

### 2026-12-23 — Orchestrator (from the P5-19 reviews)

- `mergeDirectory` needs `heldCerts` from its caller and `TrustStore` has no certificate list. Decide here where accepted
  certificates persist: without them W2 for a changed device and the certificates of past authors are lost on restart.
- Apply contacts and rotations of the whole pull before its revocations, not page by page. A revocation refused with
  `no_pin` is not marked as ingested. Merges for one user run one at a time.
- Show what `rejected` reports. Keep W1b until the user acts (EC-290).

### 2026-12-24 — Claude Opus 5.6 — Planner (from the P5-25 review)

`pinnedRecordIds` of `maintainSpace` holds the records replay still needs and every record id in the `config` of a live
opening snapshot (EC-328). Test both.

### 2026-12-29 — Claude Opus 5.6 — Planner (autonomous decision, small) and hand-off

**Where accepted certificates persist → an injected durable port of the caller** (`read` / `save` of `AdmittedCert`), as the backup and
session stores are. `pull.ts` saves before it uses a new certificate and passes the held ones as `heldCerts`; a failed save stops that
space's page before its commit. The SQLite adapter behind the port belongs to P5-58. Stored certificates are data: they are verified
again when read. Revisit if: P5-58 finds that certificates and the mirror must commit together.

P5-27, P5-54, P5-55, P5-91 and P5-92 are merged. Duties recorded for this ticket:

- pass `judged` with the committed revision to the projector; on `not_built`, `stale_revision` or a restart between commit and
  publish, recover with `rebuildDerived` (P5-27);
- pass `openEvidence` as the fourth argument of `ingestPersonal`, else a contact deleted in a later batch keeps W1b (P5-92);
- `decodePage` passes a repeated or falling `seq` and a wrong `nextSeq` through; detect them here (EC-234);
- keyring version 1 deferred while its id is deleted: test the order with real pulls (EC-346).

If the whole scope does not fit in 480 lines, finish the pull loop with its tests first and report the rest as a proposed split.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator (interrupted)

The Codex quota ran out while the first draft of `pull.ts` was being written. The draft is committed as it was: not typechecked, not
tested, not reviewed. Continue from it, or replace it.

### 2026-12-29 — Codex — Executor

Finished per-space pulls, bounded retry/full passes, durable certificates, projection and personal replay.
Caller serializes account pulls, retains chat before and W1b. Personal pages replay contacts and rotations first, revocations at pass end.
Mutations caught wrong nextSeq, chat cursor reuse, skipped restart ingestion, stale cached cutoffs and missing full-pass W5.
Split proposed for maintenance snapshot pins (EC-328), deferred keyring ordering (EC-346) and remaining guard tests. Gate left to committer.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

I read the loop against sync-protocol, P5-19, P5-27, P5-48 and P5-92 and found no wrong behaviour. The tests do not hold it in place:
18 deliberate faults in `pull.ts` all passed the 13 tests (three control faults were caught). `max_diff_lines` 480 -> 780 for the tests.

1. **Blocking.** Add tests that fail for each of these faults:
   - trust: `cache.clear()` after a fetch removed; revocations of an earlier personal page ingested before the contacts and rotations of
     a later one; `ingest` on restart treating an interrupted pass as finished; `openEvidence` not passed (a contact deleted in a later
     batch keeps W1b); `rejected` reasons not reported;
   - full pass: `fullResync` set on a page that is not the last; `syncedAt` not cleared during a full pass, or during a personal one;
     the cursor lowered by a full pass whose server ends earlier;
   - chat: an incomplete newest page with older history left starts a full pass; a stale chat still starts with `before`; `before` not
     cleared when the full pass starts; the end of history with `nextSeq` 0; a malformed last entry in a backward page;
   - failures: a changed or missing space kind; `key_mismatch` swallowed by a rebuild; a transport error (offline, 401) retried as a
     bad page.
     If a fault turns out to be unreachable, remove the code instead of testing it, and say so.
2. `lookup.fetch` saves only the certificate it was asked for. The other certificates that the same directory answer admitted are lost
   on restart, and with them W2 for those devices. Save every admitted certificate of that author, or say in the Log which port
   prevents it so that P5-58 takes it over.

The split is accepted: pinned ids for maintenance (EC-328) and the deferred keyring order with real pulls (EC-346) go to P5-93.

### 2026-12-29 — Codex — Executor (fix round 1)

Added 14 regression cases for trust replay, interrupted and short full passes, backward chat and error propagation.
Signed personal tests observe contact admission before the author's revocation, including after restart.
For deletion, the mirror receives a predecessor stub while the trust store holds the original contact.
Mutations caught stale author cache, early and restarted revocations, omitted openEvidence and rejection reporting,
premature W5, lost cursor/freshness guards, chat fallback and zero sentinel errors, missing kind checks,
swallowed key mismatch and transport retries. Restored pull.ts. All 27 pull tests passed.
P5-58 hand-off (finding 2): createRemoteSync.beginPull keeps admitted certificates in a private map.
AuthorLookup.held/fetch return one device by ID. DirectoryContext.heldCerts is read-only input.
P5-58 needs the remote adapter to expose all admitted certificates or await a durable batch save on merge.
Until then unrequested devices can lose W2 on restart. No port change within this ticket's scope.
Two web tests need sockets. Gate left to the committer.

### 2026-12-29 — Claude Opus 5.6 — Review 2: APPROVE

I ran the 18 faults again: 17 are caught. The last one, a backward page with an unreadable last row and a cursor that is not below its
rows, was a missing test; I added it (tests only) and it catches the fault. `pull.ts` did not change in this round.
Finding 2 is accepted as a duty of P5-58: the lookup port returns one device at a time, so `remote-sync` must hand over every admitted
certificate. Until then W2 can be missed after a restart for devices whose records were never read.
