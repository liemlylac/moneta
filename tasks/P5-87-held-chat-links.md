---
id: P5-87
title: Keep the last trusted wallet chat link and act on it after a non-admin change
phase: 5
status: in-progress
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-14, P5-81, P2b-05c]
allowed_paths:
  - packages/sync-core/src/local/held-links.ts
  - packages/sync-core/src/sync/held-chat-link.ts
  - packages/sync-core/test/held-links.test.ts
  - packages/sync-core/test/held-chat-link.test.ts
  - packages/sync-core/test/e2e/held-chat-link.test.ts
  - docs/spaces.md
allow_protected: [docs/spaces.md]
verify:
  - pnpm -F @moneta/sync-core exec vitest run test/held-links.test.ts test/held-chat-link.test.ts test/e2e/held-chat-link.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 900
roadmap: []
claimed_by: codex
branch: task/P5-87-held-chat-links
attempts: 0
---

## Goal

A wallet member who is not an admin cannot make a device forget the wallet's chat (EC-226).

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #9, #17, #27
- `docs/spaces.md` § The wallet's chat (`linked_chat`), rules 1, 2, 4 and 8
- `docs/sync-protocol.md` § Client storage (`held_links`)
- `docs/client-verification.md` § Warning catalogue, W24
- Contracts and Logs of P5-14, P5-81 and P5-86

## Requirements

1. `HeldLinks` port with a memory implementation and a conformance suite: one row per `linked_chat` record,
   holding the encrypted envelope of the last trusted verified version, never plaintext. It survives
   `rebuildDerived`. An SQLite adapter must be able to implement it.
2. A row is written only for a link that `resolveChatLink` calls trusted. Only a version by a room admin of the
   wallet, its deletion included, replaces or drops it. Check the row again on every load.
3. `effectiveChatLinks` combines the result of `resolveChatLink` with the held rows: removals use the held chat
   after a non-admin change, adds do not, and W24 is returned.
4. `linkRepair` returns the next version to write when this user is an admin of both spaces and no stub shows
   a newer version by a wallet admin. It writes nothing itself.
5. Apply the decision below and add its rule to `docs/spaces.md` rule 8.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [ ] A non-admin's replacement, and a non-admin's deletion, leave the held chat in use for removals, also after
      a rebuild and a restart; an admin's version replaces the row and an admin's deletion drops it
- [ ] A stub of a newer admin version stops the repair and keeps W24
- [ ] A held row whose author was never an admin, or that no longer verifies, is not used and is reported
- [ ] A device without a held row: the three cases of the decision
- [ ] Unit tests for every export, failure paths included; an e2e test from signed spaces to the result
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-87-held-chat-links.md` passes

## Out of scope

- Writing the repair and mirroring changes (P5-82), the SQLite adapter, UI

## Open questions

_None._

## Decisions

**A deletion says nothing about what it deleted → warn when the server lists a chat for this wallet.**
A device that never held the link cannot tell a non-admin's deletion of the link from any other deletion. On a
removal it returns W24 with candidates when all of these hold: it knows no live or held link, the wallet has a
winning deletion by a non-admin whose earlier kind it does not know, and a chat its user administers names this
wallet in `parentSpaceId`. The hint only causes a warning, never a removal. Without such a chat it returns
nothing: the server can hide the hint, which is an accepted residual risk like EC-185.

## Log

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Written from the P5-81 executor's report. Small: the choice is a client warning rule. Rejected: warning on every
unknown deletion, because deleting a transaction is common and the warning would lose its meaning; adding the
kind to deletions, because it changes a signed format. Revisit if: a server hides the hint in practice.
