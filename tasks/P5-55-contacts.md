---
id: P5-55
title: Verify handle lookup, contact acceptance and SAS
phase: 5′
status: review
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-19, P5-46, P2b-13, P1b-38]
allowed_paths:
  - packages/sync-core/src/client/contacts.ts
  - packages/sync-core/test/contacts.test.ts
  - packages/sync-core/test/e2e/contacts.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/contacts.test.ts && test -s packages/sync-core/test/e2e/contacts.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/contacts.test.ts test/e2e/contacts.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 800
roadmap: []
claimed_by: codex
branch: task/P5-55-contacts
attempts: 0
---

## Goal

Verify handle lookup, contact acceptance and SAS.

## Context

- `AGENTS.md` — INVARIANTS and Code conventions
- `ROADMAP.md` § Phase 5′ and Phase 6
- `docs/identity-and-auth.md` § Identity and Contacts
- `docs/crypto-spec.md` § Handle claims and pinning
- `docs/client-api.md` § Keys and Devices
- `docs/crypto-spec.md` § Short authentication string (SAS) and SAS and QR
- `docs/client-api.md` § Spaces, Users and Contacts
- `packages/crypto/src/index.ts` and `packages/sync-core/src/index.ts`
- Read the contracts and Logs of `P5-19`, `P5-46`, `P2b-13` before starting.

## Requirements

1. Implement signed handle claim and exact lookup, contact request and acceptance and the SAS inbox flow through the catalogue.
2. Verify userId, serverName, handle claim, UEK binding and pin.
3. Check SAS commitment and both confirmations before crossSignVerified.
4. Supply validated contact and cross-sign payloads to an injected personal-space writer.
5. Use the published @moneta/protocol registry, Zod schemas and codecs for every wire boundary in scope. Do not define parallel DTOs or new endpoints.
6. Keep exports internal to sync-core until the integration ticket publishes them through src/index.ts.
7. Validate external and decrypted inputs with Zod where they enter this scope. Use only @moneta/crypto for cryptography. Keep payloads, keys and ciphertext out of logs.

### npm dependencies

Use `@moneta/crypto`, `@moneta/schema`, `zod`, `@moneta/protocol`. Tooling uses `typescript`, `vitest`, `@types/node`. Use the existing workspace versions offline.

## Acceptance criteria

- [x] Matching peers reach verified status.
- [x] Unaccepted or blocked contacts cannot invite.
- [x] Bad claim, commitment, changed key and canceled SAS preserve pins and cannot release a recipient.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths. Use type assertions for type-only contracts.
- [x] Add a new end-to-end test in the allowed e2e path using the real preceding steps and an injected peer at the external boundary.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-55-contacts.md` passes.

## Out of scope

- Server implementation, platform UI and cryptographic primitive changes.
- No changes to existing tests, specs or frozen vectors.

## Open questions

None. The diff limit is settled in the Log (2026-12-29 review).

## Questions (answered in the Log)

1. What establishes both confirmations before signing? (A, recommended) Each user confirms
   locally that both people compared and agreed out of band for this transaction. Local cancel
   ends it. This cannot enforce a remote cancel after the reveal. (B) Require authenticated
   peer confirmation alongside local confirmation. Specify a signed, transaction-bound step
   and cancellation rules in the protocol and crypto package first.
2. Which records count after deletion and re-addition (EC-304)? (A, recommended) First fix
   directory evidence to retain verified tombstones and exclude deleted winners, then rewrite
   all live records. (B) Rewrite only live records with current evidence rules and keep release
   blocked while stale evidence raises W1b, even after successful SAS. Never restore deletions.

## Log

### 2026-12-22 — Moneta — Planner

Wire integration waits for the referenced catalogue and shared contracts.

### 2026-12-23 — Orchestrator (from the P5-19 reviews)

After a check of a contact's key: write a new version of **every** `contact` record of that user with the checked key,
create one if there is none, then write the `cross_sign`, then repin. In this order a withheld contact record shows as
W5. After a W1 repin write the contact records too, otherwise a second rotation blocks an honest contact until re-verified.

### 2026-12-29 — Codex — Executor (blocked at contract check)

- Requirement 3 needs a peer consent rule. Crypto-spec § SAS and QR and the published inbox
  codec stop at epk_a, before B checks the commitment. The reveal cannot prove consent.
- EC-304 explicitly precedes P5-55. Directory evidence still counts contact winners without
  processing deletions. Its implementation is outside allowed_paths.
- No implementation, tests, mutations or gate run pending these decisions.

### 2026-12-29 — Claude Opus 5.6 — Orchestrator (autonomous decision, small)

1. (A). Crypto-spec § SAS and QR step 5: each side writes its `cross_sign` on its own confirmed match, and a match proves both keys.
   "Both confirmations" in requirement 3 means each side confirms before it signs; a local cancel ends the exchange and signs nothing.
2. (B). Rewrite only live contact records and use the current evidence rules; W1b may stay for a contact that was deleted and added
   again. Never restore a deletion. P5-92 changes the evidence rule. Revisit if: P5-92 cannot be done.

### 2026-12-29 — Codex — Executor (blocked on diff limit)

- Added internal catalogue-backed handle, request, acceptance, invite and SAS flows.
  The integration supplies local acceptance, verified live contact winners and evidence-writing sync.
  Delivery hints can veto an invite. They cannot grant local approval.
- Applied both orchestrator decisions. A canceled or failed comparison holds invites on this client
  until successful verification. W1b without a sealable pinned UEK stops before SAS.
- Tests cover exact claims, binding, pins, delivery vetoes, both devices, bad reveal, cancellation,
  supersession and signing. Exhaustive guard coverage and W1 rotation remain unproved.
- Mutations caught and restored — username comparison, block check, one-shot confirmation,
  stored commitment.
- Final check failed only scope (622 lines before handoff, cap 400). Kept tests per skill.
  Lint, formatting, typechecks and 908 sync-core tests passed, including 11 new tests.
  CLI/mobile/web passed 65 tests, two web socket tests unavailable. Full gate not run.

### 2026-12-29 — Claude Opus 5.6 — Review: CHANGES REQUESTED

The claim, binding, pin, commitment and local confirmation checks are right. `max_diff_lines` 400 -> 700 (option A).

1. **Blocking.** `keys.inboxList` has no cursor, so unacknowledged items of another type or from another device can fill the
   returned page and hide the SAS message for good. Hand every item this session does not own to a required callback and
   acknowledge it only after that resolves. If it rejects, leave it unacknowledged and still process the SAS items in the page.
   P5-54 gets the same rule. Test both outcomes.
2. **Blocking.** `poll` acknowledges a commitment or reveal before its reply is sent. If that send fails, the exchange is stuck and
   the message is gone. Acknowledge after the reply is accepted, and keep the state such that the next `poll` can retry with the
   same ephemeral key and transaction. Test a failed `epk_b` and a failed `epk_a` send.
3. **Blocking.** The W1 path has no test, although the acceptance criteria name a changed key. Cover a valid rotation chain:
   every live contact record is rewritten with the new key and `verified: false`, invites follow the current evidence, and a
   later SAS verifies the new key. Also test that a key replaced without a chain leaves pin and records unchanged.
4. Test that a revoked peer device cannot complete the exchange.

### 2026-12-29 — Codex — Executor (fix round)

- Route other types and devices across the whole page through required handoff. A rejection
  leaves that item queued. Advance SAS and acknowledge only after a successful reply.
- Tested both send retries, revocation at consent, replacement without a chain, W1 rewrites,
  stale invite evidence and subsequent SAS. Shared the peer fixture to stay within scope.
- Caught and restored five mutations covering skipped handoff, early acknowledgement,
  early close, ignored revocation and skipped W1. Full gate left to the committer.
- Final skill check passed with 977 tests. Two web tests require sockets outside the sandbox.

### 2026-12-29 — Claude Opus 5.6 — Review 2: CHANGES REQUESTED

Findings 1, 3 and 4 are settled. The retry of finding 2 opens a hole, caused by the way that finding was written.

1. **Blocking.** A retry must not accept a different peer value. The server can take `epk_b`, answer with an error, and then deliver
   another validly signed commitment under the same transaction (the peer key is what SAS is meant to check, so its signature proves
   nothing yet). The attacker then picks `epk_a` knowing `epk_b` and can search for matching digits. The same holds for the initiator:
   after `epk_a` was sent, a second `epk_b` can be chosen to match. Fix: store the first valid body of each step **before** the reply
   is sent. A retry for that step continues only with an equal body; a different one ends the session for good (no digits, no reply,
   invites stay held). Test both: a failed `epk_b` send followed by another commitment, and a failed `epk_a` send followed by another `epk_b`.

`max_diff_lines` 700 -> 760 for the two tests.

### 2026-12-29 — Codex — Executor (Review 2 fixes)

- Remember the first valid SAS body before replying. A different body on retry permanently
  closes the session without digits or a reply and keeps invites held.
- Tested changed commitments and epk_b values after send failures, including replay of the
  original after refusal. Caught and restored mutations that overwrote the first body,
  allowed polling after refusal or retained the commitment when advancing to the reveal.
- Skill check passed with 979 tests. Two web tests need sockets. Full gate left to the committer.

### 2026-12-29 — Claude Opus 5.6 — Review 3: APPROVE

The first valid body of each step is fixed before the reply leaves; a different one closes the session for good, in both roles, and
the invite stays held. Read the whole flow again: no digits, signature or `verified` record without a matching local confirmation.
Integration duty (P5-58): `handoff` must store the item durably before it resolves, as in P5-54. `max_diff_lines` 760 -> 800 for the log.
