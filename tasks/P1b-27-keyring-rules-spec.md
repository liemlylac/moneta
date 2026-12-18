---
id: P1b-27
title: Keyring rules in the spec: genesis, replay order, epoch triggers, admin rules
phase: 1b
status: done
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
  - docs/server.md
  - tasks/P1b-27-keyring-rules-spec.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/server.md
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
      human decisions D1–D6, Q3, Q4, items 9–10, Q6, H1–H5 (Log, 2026-12-16) and the autonomous
      decisions of 2026-12-18
- [x] Item 11 written as the most conservative rule, marked for the human to confirm at merge
- [x] `architecture.md`, `spaces.md`, `client-verification.md` and `sync-protocol.md` agree with it
- [x] No byte encoding, KDF label, AAD field or test vector file changed (H2 changes the inner
      `keyringHead` JSON shape in the spec only; code follow-up below)
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P1b-27-keyring-rules-spec.md` passes

## Open questions

All earlier questions are resolved (D1–D6, Q3, Q4, items 9–11, Q6, H1–H5, round-3 #1). Still
open:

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
2. **Resolved** (2026-12-18, autonomous, option B; written into the spec, see Log).
3. **Resolved** (2026-12-18, autonomous, B with `role` in `sealed`; written into the spec, see Log).
4. **Follow-ups, not this PR:** a W16 resolution flow (the server refuses a forked branch's writes,
   so the banner is the only remedy); what happens to an offline writer's unpushed records at a
   stale epoch (refused after any epoch change, now more often under K3); sync-protocol § Pull's
   JSON example lacks `version` / `dev_seq` / `prev_hash` (pre-existing).
5. **For the human (AGENTS.md, which agents may not edit):** the reviewer suggests amending
   INVARIANT #27 to name H1's exception (server `seq` picks among competing valid transitions).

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

### 2026-12-18 — Claude Opus 5.5 — Planner (autonomous decision)

The human did not answer Open questions 2 and 3 or round-3 finding 1, and asked for decisions to be
made without them (`docs/ai-workflow.md` § Autonomous decisions). Analyst A, Analyst B and an
independent Judge each analysed head cf5727f; every premise below was re-checked against the
cited lines on that head. Status back to `in-progress`, attempts 0; `docs/server.md` added to
`allowed_paths` for the stub key.

**OQ2 (tie refusal vs rule 8) → B.** The server mirrors client LWW: it keeps the
`(version, author_device_id)` maximum as the row and stores every other accepted copy (a tie loser,
or a stale lower version) as a stub with its own `seq`. It refuses a different record under a
stored `(record_id, version)` only when that version is 1 (id squatting) or the stored copy is from
the same device (self-equivocation). Rejected A (store the refused tie as a stub, re-write as n+1):
LWW gives the tie to the lower device id (sync-protocol:106-108), so the winner can be a stub with
no ciphertext, and fixing that means "row beats stub", i.e. server arrival order decides — a second
exception to INVARIANT #27 on top of H1. Fixes the executor writes with it:

- `record_stubs` primary key `(space_id, record_id, version, author_device_id)` (crypto-spec:335,
  server.md:186 collide when two copies of one version become stubs).
- Stubs carry their accept `seq` and are returned by pull, without ciphertext (today pull lists rows
  only, sync-protocol:41-60; rule 3 needs stubs present, crypto-spec:257-266).
- The version chain ("some n−1 present", crypto-spec:259-261) accepts a missing n−1 below the purge
  horizon the same way `dev_seq` does (rule 7), or a resync after 90 days rejects edited records.
- The server refuses any `version` > 1 of a record it accepted in a transition batch (both analysts:
  a member could otherwise replace a keyring record's ciphertext and fresh devices get W5 forever).
- sync-protocol:116 re-push stays; it now converges because the row is the LWW maximum.
  Premises checked: sync-protocol:79-81, 106-117; crypto-spec:257-266, 290-293, 335, 382-385;
  server.md:186, 228. Revisit if: records become author-only (then cross-device ties are invalid
  anyway and B still holds).

**OQ3 + round-3 #5 (server index after a bogus transition) → B, with `role` in each `sealed` entry.**
All three analyses agree that no rule built only on what the server sees today separates an admin
from any member or former member (membership records are under `EK`, crypto-spec:414), so plain A
(retroactive repair: the attacker writes the "later" records too) and plain B (structural checks)
both let a non-admin freeze the space. Decision:

- `epoch` payload: `sealed: [{ userId, serverName, role, enc, ct }]` under `K_pub`; clients check
  the roles equal the state at `e+1` in the all-or-nothing list (W10).
- The server accepts a transition into `e′` only if its parent (`keyringHead.hash`) is an accepted
  `epoch` record of `e′−1` on the server's chain (the tip or an ancestor of it), the author's user is
  `admin` in the parent's `sealed` and present in the tip's `sealed`, the inner `epoch` equals the
  envelope `epoch`, and `sealed` is well formed (unique `(userId, serverName)`, 1–6 users, ≥ 1
  admin, author included, `enc` 32 / `ct` 81 bytes). Genesis only when the space has no epoch.
- The tip is the newest accepted transition; the current epoch is the tip's epoch; `space_members`
  is the tip's `sealed`. An admin client that sees W4/W12 because the tip is a transition it did not
  apply writes a rotation on top of its applied epoch (replaces sync-protocol:96-99). This keeps
  H1 intact: clients still pick the lowest-`seq` valid transition, and the server checks stay abuse
  control (client-verification:19-20).
- The server reads `K_pub` records only through `packages/crypto` (#2) and never logs them (#3).
  Residual, accepted: a malicious room admin can still get a semantically invalid transition followed
  until another admin rotates — an admin can already remove everyone. New exposure: the server learns
  who is admin; it already sees who writes `epoch` records (only admins), and roles carry no financial
  or message meaning (#1). Inner-JSON change of the H2 kind: must land with the H2 code ticket, before
  the P1b-20 vector freeze. Also fix crypto-spec:89-90 ("co-members' clients … start a new epoch"),
  which contradicts admin-only transitions (:429): non-admin clients ask an admin client instead.
  Premises checked: crypto-spec:89-90, 357, 366-374, 414, 429; sync-protocol:89-99;
  client-verification:19-20; server.md:181-186. Revisit if: the human rejects exposing roles to the
  server — then fall back to the union of `sealed` lists per epoch and accept the member-DoS.

**Round-3 #1 (covered role changes leaving no admin) → B.** Collapse covered role changes to the last
one per user in `(author_device_id, dev_seq)` order (bytewise canonical text, ascending, as LWW),
apply net promotions, then net demotions, and skip a demotion that would leave no admin; skip a
change whose target is not a member. Authority stays checked at `e`. A skipped change gets its own
silent state (not W3-counted, not `superseded`, never re-written) and a badge on its author's
device; a client refuses to write a demotion that leaves no admin in its own view. Rejected A
(void the whole transition): `seen` is the highest `dev_seq` held (crypto-spec:268), so every later
transition covers the same changes — two admins demoting each other, or one admin on purpose,
freeze the space for good and stop device revocation (crypto-spec:87-88, 386) from ever taking
effect. Premises checked: crypto-spec:268, 409, 418-432, 446-452; client-verification W14 row.
P1b-20 adds fixtures for a mutual demote and a last-admin self-demote.

Also open for the executor (no decision needed): round-3 findings 2, 3, 4, 6, 7, 8, 9, 10.

### 2026-12-18 — Claude Opus 5.5 — Executor (fix round 4)

Branch `task/P1b-27-keyring-rules-spec-fix3` (from 08c6169). Wrote the three autonomous decisions:
**OQ2 B** (sync-protocol § Push, crypto-spec rules 2–3, `record_stubs` with `seq` and key incl.
`author_device_id`, server.md, pull returns stubs, version > 1 of a transition-batch record
refused); **OQ3 B** (`role` in `sealed`, server acceptance rule, tip / current epoch /
`space_members`, admin recovery rotation replaces the old W5 paragraph, crypto-spec:89-90 fixed);
**round-3 #1 B** (state at `e+1`, `skipped` state, client refusal). Round 3: [2] § Genesis adopts the
own user's named chain before TOFU, own chains disagree → W16, no writes under W16 (rule 5, W16
row); [3] non-admin `epoch` record skipped before any completeness wait; [4] step 5 rewritten, the
qualifier binds only the first clause, pending role change = `verified`, not yet effective; [6]
trust row names the transition pick; hostile row narrowed to non-competing records (the cell width
did not fit the suggested text; the "Pick the winner" row covers competitors); [7] [9] [10] [11] as
asked; [8] admitting transition exempt from "applied its parent", inviter checked as `admin` in the
parent `epoch` record's `sealed` (readable under `K_pub`) and in the `member_list`.

Readings I made: own-chain adoption takes the named `epoch` record with the highest envelope
`epoch`, "own user's records" = signed by devices chaining to its own UMK (they cannot be fully
verified before a genesis is pinned); a missing version _n − 1_ is accepted when the version _n_
copy's own `dev_seq` is below its device's floor (a checkpoint writer verified the chain there);
among several admitting transitions a joiner applies the lowest `seq`, and a lower-`seq` one that
does not seal to it raises W16. The `role` field must land with the H2 code ticket (Open question
1). Reviewer: check those readings and the server acceptance wording.

### 2026-12-18 — Claude Opus 5.5 — Orchestrator

Merged into `develop` with the stack P1b-27 … P1b-30 (reviewer APPROVE of P1b-30 at 80f2c77 stands in
for human_review; earlier CHANGES REQUESTED rounds were resolved by the next ticket in the stack).
Open edge cases are in `tasks/EDGE-CASES.md`.
