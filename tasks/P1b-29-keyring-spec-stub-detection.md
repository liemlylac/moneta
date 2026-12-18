---
id: P1b-29
title: Keyring spec: detectable stubs, stub-aware transitions, neutral warnings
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
  - docs/client-verification.md
  - docs/sync-protocol.md
  - docs/server.md
  - tasks/P1b-29-keyring-spec-stub-detection.md
  - tasks/QUESTIONS.md
allow_protected:
  - docs/crypto-spec.md
  - docs/spaces.md
  - docs/client-verification.md
  - docs/sync-protocol.md
  - docs/server.md
verify:
  - pnpm format:check
max_diff_lines: 350
roadmap: []
claimed_by: Claude Opus 5.5
branch: task/P1b-29-keyring-spec-stub-detection
attempts: 0
---

## Goal

Fix P1b-28's round-2 review findings, split out because P1b-28 reached its diff limit (486/500)
and its second CHANGES REQUESTED. After this ticket every way a server or member can misuse a stub
ends in a warning the client derives from data it holds.

**Stacked on P1b-28** (itself stacked on P1b-27). The branch is cut from
`task/P1b-28-keyring-spec-round4` at af76fbb. Run the gate with
`GATE_BASE=task/P1b-28-keyring-spec-round4`. P1b-27 and P1b-28 are not in `depends_on` only because
they are still `review`; the three merge together, in order, after the human approves them.
P1b-28's round-2 CHANGES REQUESTED is resolved by this ticket.

## Context

- `AGENTS.md` — INVARIANTS (esp. #1, #3, #10, #27)
- `tasks/P1b-28-keyring-spec-round4.md` and `tasks/P1b-27-keyring-rules-spec.md` (on this branch) —
  whole Logs, especially D-1 and D-2
- Round-2 review: `/Users/thanhliem/sources/liemlylac/moneta/.git/moneta-ai-reviews/P1b-28.md`, the
  last report (head af76fbb)
- `docs/crypto-spec.md` § Records (stubs, rules 2, 3, 8), § Keyring and epochs
- `docs/sync-protocol.md` § Push; `docs/client-verification.md` § Record pipeline, state and
  warning tables, hostile-server tests; `docs/server.md` intro

## Requirements

**Standing human rule (2026-12-18):** every security fault must be detectable by the client — the
client re-verifies on its own and shows the user a warning; prefer a visible warning over a silent
outcome, even at an availability cost. The decisions below follow directly from it (recorded in the
Log as decided by that rule, not by the autonomous protocol).

1. **S-1 Refused records always get a signed follow-up (finding 1, option A).** Every refused record,
   keyring records included, gets a signed next version from its author: the redo, or a signed
   deletion version. Any stub that is the highest version of its record, or the LWW top at its
   version, with no later version from its author, marks the space incomplete (W5). Remove the
   version-1 exemption (executor reading 1 of P1b-28). Define the version-2 deletion of a keyring
   record: it never makes the refused transition a candidate and is not itself a transition.
   Rejected B (accept silent hiding of version-1 records): breaks the standing rule.
2. **S-2 Stubs inside a transition (finding 2).** A transition with a stub anywhere in its `dev_seq`
   range is incomplete (pending, then W5), never invalid. W10 and W19 apply only to a transition held
   fully as rows. W20 applies only to an `epoch` record the client finally skipped or superseded; a
   record naming a pending transition waits and blocks writes, like W5b. Fix the hostile rows "Hide
   an `epoch` / `membership remove`" and "Withhold one record of a transition" so they hold when the
   server stubs instead of withholding.
3. **S-3 W20 severity (review's decision point).** W20 is a banner that blocks writing when the named
   branch's `sealed` removes a user the applied branch keeps (the client might be writing to a user
   the other branch removed); otherwise it stays a badge.
4. **Finding 3.** Replace W19's joiner path with a neutral warning that names both people, e.g.
   "Your invite from Bob lost to Alice's change; Bob has not re-added you" (new code or a W19
   variant). W19 itself uses the verified role of the transition's author, not "room admin" (nit 7).
5. **Finding 4.** For a stub on top, W5 names the stub's signed `author_device_id` as a possible
   cause ("Bob's device has not re-sent a change, or the server is withholding it").
6. **Finding 5.** In crypto-spec and sync-protocol: "redoes once after the refusal, then at most once
   per newly applied epoch".
7. **Finding 6.** A stub with no row is checked for shape, certificate chain, signature and ordering
   only (not membership at its epoch); say so in pipeline step 2 and crypto-spec stubs.
8. **Nit 7.** Wrap sync-protocol.md:121 and server.md:15 to 100 characters.
9. Record S-1, S-2, S-3 in `tasks/QUESTIONS.md` under **Answered** (2026-12-18, "by the standing
   rule").
10. Do not change any byte encoding, KDF label, AAD field, payload field or vector file.

## Acceptance criteria

- [ ] S-1, S-2, S-3 and findings 3–7 written normatively, consistent across all five docs
- [ ] The Log walks: server hides a new record by serving only a stub; server flips LWW with a stub;
      server stubs one record of an honest transition; member never redoes a refused edit; honest
      joiner race with an offline inviter — each ends in a named warning derived from client data,
      with the right party named
- [ ] No byte encoding, label, AAD, payload field or test vector changed
- [ ] `GATE_BASE=task/P1b-28-keyring-spec-round4 scripts/ai/gate.sh tasks/P1b-29-keyring-spec-stub-detection.md`
      passes

## Out of scope

P1b-27 Open questions 1 and 4; AGENTS.md (human only); `docs/architecture.md` threat model
(follow-up for D-2); code under `packages/`.

## Open questions

## Log

### 2026-12-18 — Claude Opus 5.5 — Planner

Split from P1b-28 after its round-2 review (CHANGES REQUESTED at af76fbb, diff 486/500, second
round). The human asked not to be asked again and set the standing rule above; S-1 (option A) and
S-3 (banner when the other branch removes someone) follow from it directly, S-2 and findings 3–8 are
executor work as the reviewer suggested.
