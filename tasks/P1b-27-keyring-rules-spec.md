---
id: P1b-27
title: Keyring rules in the spec: genesis, replay order, epoch triggers, admin rules
phase: 1b
status: in-progress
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
max_diff_lines: 450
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

- [x] § Keyring and epochs states K1–K4 and the payload assumption normatively
- [x] `architecture.md`, `spaces.md` and `client-verification.md` agree with it
- [x] No byte encoding, label, AAD or test vector changed
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-27-keyring-rules-spec.md` passes

## Open questions

Blocked for the human (fix round 1, review of 68d8ef5, findings in brackets). Each is a security
decision the executor must not take; the reviewer's recommendation is in **bold**.

1. **D1 Concurrent transitions are unbounded in time** [1, 13]. A competitor for `e+1` may appear
   at any time, and `author_device_id` (UUIDv7) can be ground low: it supersedes a whole epoch
   retroactively, or undoes its author's own removal. A server withholding one of the two decides
   what a reader sees, and a from-join reader cannot tell `hidden` from `superseded`. Options:
   (a) as written; (b) **each `epoch` record names its parent via `keyringHead`, an applied
   transition is final locally, a later competitor raises a fork banner instead of superseding**;
   (c) a `seq`/time window (server-asserted, against #27).
2. **D2 A from-join joiner cannot replay** [2]: earlier `membership` records are under keys it never
   receives. (a) **the admitting transition carries a signed `{members, roles, historyFrom}`
   snapshot under `EK_{e+1}`**; (b) the joiner trusts the admitting `epoch` record's `sealed` list.
3. **D3 An honest server accepts one `epoch` record per `e+1`** (`sync-protocol.md` § Push), so
   arrival order decides and the loser's chain keeps a hole [4]. (a) **sync-protocol: the server
   accepts every `epoch` record for the current or next epoch**; (b) first-accepted wins (the
   server chooses).
4. **D4 Leave** [5, was Q1]: the leaver's device generates `EK_{e+1}` and the `sealed` list, so it
   can keep the key, seal to outsiders or wedge the space. (a) as written (honest leaver only);
   (b) **leave = `membership remove` of self under the current `EK`, no epoch; the next admin
   client writes the transition**. Pipeline step 2's leave case follows the choice.
5. **D5 Role-change order** [7, was Q5]. (a) **role changes at `e` are checked against the state at
   `e` and applied together after the transition into `e+1`; a set leaving no admin is invalid as
   a whole**; (b) per-device `dev_seq` order.
6. **D6 Second genesis** [15]: any member can write an `epoch = 0` record and brick the space (W15).
   (a) as written; (b) **pin the first verified genesis `record_hash`, ignore later ones**.
7. **Q3 Re-write after losing** [3]. Fixed: the re-write now uses the newest valid epoch and the
   D18 key class (it contradicted writer rule 5 and dropped `HK`, breaking #14). Open: (a) only the
   losing author re-writes, its membership change silently dropped; (b) **every author re-writes
   its own superseded records, after the loser redoes its membership change on top of the winner**.
8. **Q4 One device, two `epoch` records for one `e+1`** [12]. (a) **lower `dev_seq` wins, device
   flagged (W9)**; (b) both ignored; (c) lowest `record_id`.
9. **Readers never check the `sealed` list** [6, was Q2]. (a) **an `epoch` record is valid only if
   its recipients are exactly the members of the resulting state**; (b) no check. Depends on D2/D4.
10. **Keyring records mutable** [8]: the version chain allows re-versioning or deleting a
    `membership` / `epoch` record. (a) written once, a higher version or delete is invalid;
    (b) allowed under rules to define. No reviewer recommendation.
11. **Transition contents** [10]: which actions one transition may carry, whether a missing `e`
    leaves `e+1` pending, and whether one invalid `membership` record invalidates the whole
    transition. No reviewer recommendation.
12. **Q6** `sync-protocol.md` § Conflicts does not say which side of the tie-break wins; follow-up
    ticket (outside `allowed_paths`).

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
