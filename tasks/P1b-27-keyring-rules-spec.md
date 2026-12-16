---
id: P1b-27
title: Keyring rules in the spec: genesis, replay order, epoch triggers, admin rules
phase: 1b
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P1b-01]
allowed_paths:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/architecture.md
  - docs/client-verification.md
  - docs/sync-protocol.md
  - tasks/P1b-27-keyring-rules-spec.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/architecture.md
  - docs/client-verification.md
  - docs/sync-protocol.md
verify:
  - pnpm format:check
max_diff_lines: 600
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-27-keyring-rules-spec
attempts: 0
---

## Goal

`crypto-spec.md` § Keyring and epochs defines how a client rebuilds a space's keyring from verified
records alone, so P1b-08 can be implemented without guessing. The human answered P1b-08's open
questions K1–K4 on 2026-12-16 by accepting the recommendations written in that ticket.

## Context

- `AGENTS.md` — INVARIANTS (esp. #12, #13, #14, #27)
- P1b-08's Open questions: `git show task/P1b-08-keyring:tasks/P1b-08-keyring.md`
- `docs/crypto-spec.md` § Records, § Integrity against a withholding server, § Keyring and epochs,
  § Encodings
- `docs/spaces.md` § Spaces, § History visibility
- `docs/architecture.md` glossary (epoch)
- `docs/client-verification.md` § Record pipeline and the warning table
- `docs/sync-protocol.md` § Push (LWW tie-break), § Conflicts

## Requirements

Write these decisions into the spec (concise normative text, no code):

1. **K1 Genesis (option A).** Genesis is the single `epoch` record with `epoch = 0`, plus a
   `membership add` (role `admin`) of its own author under `EK_0`, from the same device. That author
   is the first admin. Two different `epoch = 0` records in a space are equivocation: the space is
   invalid. No new signed object.
2. **K2 Replay order.** Replay by `epoch`, using signed fields only. A change that starts `e+1` is
   valid only if its author is an admin in the state at `e`.
   - (a) Two different `epoch` records for the same `e+1`: the one with the lowest
     `author_device_id` (bytewise) wins, the same tie-break as LWW. The loser's membership records
     are ignored. Records written under the losing `EK` are not accepted by readers (they never
     reach a derived table and do not stall sync, INVARIANT #27); the losing author's client, on
     seeing it lost, re-writes each such record of its own as a new version under the winning
     epoch's `EK`. **This sub-point is the orchestrator's default; the human confirms it when
     approving the merge.** Check that it is consistent with § Integrity (version chain, stubs,
     `dev_seq`) and say so in the Log; if it is not, write the conflict under Open questions.
   - (b) One epoch transition may carry several membership records: all under `EK_{e+1}`, from the
     same device as the `epoch` record, applied together against the state at `e`.
   - (c) A membership record is tied to the epoch it starts by: same `epoch`, same author device,
     decrypts under that `epoch` record's `EK`. Otherwise it is ignored, with a warning (add a code
     to the client-verification table if none fits).
3. **K3 Epoch triggers (option A).** Every `add` and `remove` starts a new epoch. The joiner gets
   `EK_{e+1}` from the `epoch` record (under `K_pub`); an `all` joiner gets older keys through a
   `key_share` under `EK_{e+1}`. A `role` change starts no epoch and is encrypted under the current
   `EK`. Fix the `architecture.md` glossary so it no longer contradicts this (revocation, from-join
   invite and rotation remain triggers too).
4. **K4 Admin rules.** Admins may remove or demote anyone, admins included. Removing or demoting the
   last admin is invalid. A member may write `remove` for themselves only (leave); it starts the
   next epoch like any remove and is sealed to the rest, so a leaver cannot read later records.
5. **Payload assumption (accepted).** Keyring payloads use a `kind` discriminator
   (`membership` | `epoch` | `key_share`); binary fields (`enc`, `ct`) are base64url without
   padding; `role` ∈ `admin` | `member`.
6. Keep `spaces.md` consistent with the above. Do not change any byte encoding, label or AAD.

## Acceptance criteria

- [x] § Keyring and epochs states K1–K4 and the payload assumption normatively, as amended by the
      human decisions D1–D6, Q3, Q4, items 9–10, Q6 and H1–H5 (Log, 2026-12-16)
- [x] Item 11 written as the most conservative rule, marked for the human to confirm at merge
- [x] `architecture.md`, `spaces.md`, `client-verification.md` and `sync-protocol.md` agree with it
- [x] No byte encoding, KDF label, AAD field or test vector file changed (H2 changes the inner
      `keyringHead` JSON shape in the spec only; code follow-up below)
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-27-keyring-rules-spec.md` passes

## Open questions

All earlier questions are resolved (D1–D6, Q3, Q4, items 9–11, Q6, H1–H5). Still open:

1. **H2 code follow-up (new ticket, before P1b-08 and before the P1b-20 vector freeze).** The spec
   now has `keyringHead = { recordId, version, hash }`. Change `packages/crypto/src/v2/records.ts`
   (`KeyringHead`, inner parse: `hasExactKeys(keyringHead, ['recordId', 'version', 'hash'])`, `hash`
   base64url of 32 bytes), `packages/crypto/src/v2/integrity.ts` (rule 4 `missingKeyringHeads`: a
   head is held only by the record with that `record_hash`, not "that version or newer"), and the
   tests that build heads: `packages/crypto/test/v2/records.test.ts`, `integrity.test.ts`,
   `e2e/signed-records.test.ts`, `e2e/device-chain.test.ts` (editing existing tests needs the
   human's allowance). No vector file changes here: `vectors-v2.json` does not exist yet and
   `vectors.json` (v1) has no `keyringHead`. Same ticket or P1b-08: Zod schemas with exact keys for
   `member_list` and `kind`; P1b-20: a keyring fixture in `vectors-v2.json`; Phase 2b: `spec/`
   entries (INVARIANT #24).
2. **H2's server refusal vs. LWW ties and writer rule 8.** Two devices editing one record at once
   both write `version n`; the server now refuses the second, but rule 8 retries a sealed record
   forever and rule 3 needs its `dev_seq` present, so that device's chain gets a hole (W5 for
   everyone). Options: (a) the server stores a refused tie as a stub (accounting holds) and the
   writer re-writes as `n+1`; (b) refuse only when the stored record is version 1 by another
   device. Needed before the server push endpoint, not before P1b-08.
3. **Server index after an invalid first transition.** `space_members` follows the first accepted
   transition per epoch, but the server cannot tell an invalid one (non-admin author, bad
   `sealed`). The recovery rotation repairs clients, not the index, so members that the invalid
   `sealed` list leaves out are refused at the server (W4, W12). Needs a choice (e.g. the index
   follows the transition that a later accepted `epoch` record names as parent).
4. **Follow-ups, not this PR:** a W16 resolution flow (the server refuses a forked branch's writes,
   so the banner is the only remedy); what happens to an offline writer's unpushed records at a
   stale epoch (refused after any epoch change, now more often under K3); sync-protocol § Pull's
   JSON example lacks `version` / `dev_seq` / `prev_hash` (pre-existing).

## Log

### 2026-12-16 — Claude Opus 5.5 — Planner

Created from P1b-08's K1–K4 after the human accepted the recommendations. P1b-08 depends on this.

### 2026-12-16 — Claude Opus 5.5 — Executor

Wrote K1–K4 and the payload assumption into `crypto-spec.md` § Keyring and epochs (new
subsections Genesis, Epoch transitions, Replay, Concurrent transitions); added the `superseded`
case to § Records trial decryption; `client-verification.md` gets a `superseded` state, step 5
carve-out, W14 (membership record not in its transition) and W15 (two genesis records);
`spaces.md` § Spaces roles and D18 `all` delivery; `architecture.md` epoch glossary. No encoding,
label, AAD or vector changed.

K2(a) second half vs § Integrity: **consistent** with the version chain, stubs, `dev_seq` and
`prev_hash`. Superseded records stay in the author's chain and count for accounting; the re-write
is an ordinary new `version` (the superseded one becomes its stub, so `version n−1` is present)
with the next `dev_seq`, under the same epoch number, so writer rule 5 holds. One tension, fixed in
the text: trial decryption called a record no held key opens "an error" for a full-key reader; a
`superseded` carve-out was added there and in pipeline step 5. Gaps found are under Open
questions (1 is a conflict with K4's stated guarantee, 2 a confidentiality gap of K2(a)).
Reviewer: check the Open questions, and that W14/W15 severities fit.

### 2026-12-16 — Claude Opus 5.5 — Executor (fix round 1)

Branch `task/P1b-27-keyring-rules-spec-wip` (from 68d8ef5). Fixed corrections needing no design
choice: writer rule 5 says "newest valid epoch" [11]; the superseded re-write uses that epoch and
the D18 key class [3, part]; residual risk of superseded records stated [16]; pipeline step 2
checks a transition's author against the state at `e` and leaves genesis to § Genesis [9, part];
`key_share` only from an admin, per the section's "signed by an admin's device" [14]; two
hostile-server rows (W14, W10) whose results do not depend on D1–D6 [17]. Everything else is a
decision, now Open questions 1–12 (old Q1–Q6 folded in); status blocked. Nits [18] not addressed. Gate passed (206/250 lines).

### 2026-12-16 — Claude Opus 5.5 — Planner (human decisions)

The human accepted the reviewer's recommendation for every Open question that has one: D1 (b),
D2 (a), D3 (a), D4 (b), D5 (a), D6 (b), Q3 (b), Q4 (a), item 9 (a), item 10 (a, keyring records
written once), Q6 (define the LWW direction). `docs/sync-protocol.md` added to `allowed_paths` and
`allow_protected` for D3 and Q6; `max_diff_lines` raised to 450. Item 11 (transition contents) has
no recommendation: the executor writes the most conservative rule and marks it as the
orchestrator's default for the human to confirm at merge.

### 2026-12-16 — Claude Opus 5.5 — Executor (fix round 2)

Wrote the human decisions into the spec. `crypto-spec.md` § Keyring: transitions carry `add` /
`remove` records, a `member_list` when they add (D2), the `epoch` record last with `keyringHead` =
parent (D1); new subsections Roles and leaving (D4, D5) and a rewritten Concurrent transitions (D1
local finality + lowest `author_device_id` only before applying either, Q3, Q4); genesis pinned by
`record_hash` (D6); `sealed` recipients = members of the result (item 9); keyring records written
once (item 10); writer rule 5 and the `keyringHead` rule 4 adjusted. `sync-protocol.md`: the server
accepts every transition into the current or next epoch (D3); LWW tie: lower `author_device_id`
wins (Q6). `client-verification.md`: step 2 (transition, from-join, leave), step 5, W10, W14, W15
(banner, space carries on), new W16 (fork) and W17 (`member_list` mismatch), three hostile-server
rows. `spaces.md` roles, leave and from-join step 3; `architecture.md` glossary back to its own
width. No encoding, label, AAD or vector changed.

**Item 11, orchestrator's default (human confirms at merge):** a transition is all or nothing (one
invalid record ignores all of it, W10); it is applied only when complete (every `dev_seq` of its
device up to the `epoch` record) and after its parent, else it and everything later stays pending;
it carries only `add` / `remove` records (each user once, never removing its own author), a
`member_list` if it adds, and one `epoch` record, last, in one batch with consecutive `dev_seq`.

Rules derived to make the decisions fit together, to confirm with item 11: a writer applies its own
transition only when it pulls it back (else Q3's "loser redoes" could never happen); role changes
at `e` join the state at `e+1` only if the `e+1` `epoch` record's `seen` covers them, else they are
superseded and re-written (deterministic, no late flip under D1); a leave changes nothing until an
admin's transition removes the leaver; a Q3 re-write never goes under an epoch sealed to a user the
superseded record's epoch excluded (the reason for "after the loser redoes"). Open questions 1–2
remain, non-blocking. Reviewer: check the derived rules and W16/W17 severities.

### 2026-12-16 — Claude Opus 5.5 — Planner (human decisions, round 2)

The human accepted every recommendation of the round-2 review: H1 (a) among valid, complete
transitions into `e+1` that name the applied parent, the lowest server `seq` wins; an applied
transition stays final, a later competitor is superseded and Q3 runs; W16 only for a lower-`seq`
competitor or a foreign parent. This is a narrow, explicitly stated exception to "signed fields
only" and to INVARIANT #27, accepted by the human: a server can pick the winner but cannot read or
forge anything, and a dishonest pick shows as W16. H2 (a) add `hash` (record_hash) to
`keyringHead`; the server refuses a different record under a stored `(record_id, version)`. H3
forbid the re-write only to users the losing transition removed; a from-join user the winner added
gets it under `HK` (D18); a waiting record shows a "could not re-send" badge. H4 a valid
`key_share` clears `historyFrom` from the next epoch (covered by `seen`). H5 the client writing a
role change also writes a rotation in the same operation.

### 2026-12-16 — Claude Opus 5.5 — Executor (fix round 3)

Wrote H1–H5 and the round-2 findings that need no new choice. `crypto-spec.md`: **H1** in §
Concurrent transitions (candidates = transitions naming the applied parent, taken in `seq` order:
invalid skipped, incomplete holds the decision, first complete valid one applied and final; higher
`seq` superseded silently; lower `seq`, foreign parent or a `keyringHead` naming an unapplied
`epoch` record → W16; stated as the one exception to signed fields only and INVARIANT #27, with its
residual risk), § Replay points to it; **H2** `keyringHead = { recordId, version, hash }` in rule 4,
matched by `record_hash`; **H3** re-write forbidden only to users the losing transition removed,
from-join users the winner added get it under `HK`, waiting records get W18; **H4** a covered
`key_share` clears `historyFrom` at `e+1`; **H5** a role change comes with a rotation in the same
operation (spaces.md, glossary). Round 2: [2] one definition of the state at `e+1` (transition
records, then covered role changes, then H4) used by `member_list`, `sealed` and replay; Complete
needs every record `seen` covers; [4] admin recovery rotation and [5] `space_members` follows the
first accepted transition (sync-protocol § Push), plus the H2 server refusal; [6] covered role
changes in `(author_device_id, dev_seq)` order, last per user wins; [9] `superseded` defined in
step 5, before `hidden`; W9 row covers two transitions from one device; [10] `member_list` equality;
[11] fresh device via the `keyringHead` W16 rule; [12] genesis "exactly one", from-join pins its
admitting transition; [13] "at most 6 users", last admin's leave valid but not acted on. No KDF
label, AAD field or vector file changed. Open questions 2–3 are conflicts found while writing H2
and [4]/[5]; 1 is the H2 code follow-up.
