---
id: P5-82
title: Write the chat link and mirror wallet membership changes to the chat
phase: 5
status: todo
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-81, P5-84, P5-29, P5-86, P5-87]
allowed_paths:
  - packages/sync-core/src/client/wallet-chat.ts
  - packages/sync-core/test/wallet-chat.test.ts
  - packages/sync-core/test/e2e/wallet-chat.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/wallet-chat.test.ts && test -s packages/sync-core/test/e2e/wallet-chat.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/wallet-chat.test.ts test/e2e/wallet-chat.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 450
roadmap: []
claimed_by:
branch:
attempts: 0
---

## Goal

A wallet membership change reaches its chat by the rules of spaces.md, surviving failures.

## Context

- `docs/spaces.md` § The wallet's chat (`linked_chat`), all rules
- `docs/crypto-spec.md` § Epoch transitions and Other keyring rules
- Logs of P5-81 and P5-84

## Requirements

1. `linkChat` writes `linked_chat` under `EK`, never `HK`. `rewriteOnInvite` writes its next version under `EK_{e+1}` for a from-join invite only if the link is trusted and this user is a chat `admin`; else it writes none and returns W24 (rule 7). An admin of both may re-write an untrusted link after confirming the chat by name through an injected prompt.
2. Adds and promotions are mirrored only over a trusted link; an add only if every chat member was already a wallet member before the change; a promotion only for a user already in the chat. Otherwise change the wallet only and return W24.
3. Removals and demotions apply to each trusted named chat in the same operation, never leaving a chat without an admin. Over an untrusted link change nothing in the chat by itself: ask through the prompt, naming the chat, only if this user is its `admin`. Whenever the chat keeps the removed user, return W24.
4. While two live links name different chats, withhold adds and apply the removal rule to each.
5. Persist the mirror intent as a P5-86 obligation before enqueuing the wallet transition; clear it only when the chat's applied state shows the result. The intent carries subject user, action and chat id; its `id` is built from the `record_id` of the wallet's `membership` record, so a later change of the same user is a new intent. While the wallet batch is unresolved the intent waits. Once it is applied, a retry changes the chat only while the wallet's applied state still shows that change (the user is absent, or has that role). If the applied state shows the batch lost, never on the push answer alone, or a later wallet change undid it, the intent is closed as superseded; a redone transition has a new `membership` record and so a new intent. Export `recordMirrorIntent` and `retryMirrors` for the session (P5-58) to call; a rerun writes nothing twice.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [ ] Cases for every rule above, including an add refused because a chat member is outside the wallet and an invite that leaves an untrusted link untrusted.
- [ ] An intent whose wallet batch is still queued is kept and does nothing; one whose batch was refused
      never removes the user from the chat; the user removed, re-added and removed again leaves the chat
      twice (two intents).
- [ ] Kill between the wallet and the chat transition, restart: the next sync finishes the chat change exactly once.
- [ ] e2e: a fresh device (empty mirror, one sync) removes a member and both spaces rotate, the removed user opens neither next record; a listing with a forged `parentSpaceId` changes nothing in the named or forged chat.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-82-linked-chat-mirroring.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 1, write side and retries.

### 2026-12-22 — Claude — Planner (review round 2)

Finding 3: the session composes this with P5-84, so the dependency stays.

### 2026-12-22 — Claude Opus 5.6 — Planner (review round 3)

Intents get an id per wallet change, and a retry never acts on a wallet change that did not land or was undone.

### 2026-12-22 — Claude Opus 5.6 — Planner (plan review round 4)

Edge case from the approving review written into the requirement.

### 2026-12-23 — Claude Opus 5.6 — Planner

Waits for P5-87: removals use the held link after a non-admin change, and this ticket writes its `linkRepair`.
W24 names a user as `userId:serverName`, as P5-81 does.
