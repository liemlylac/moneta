---
id: P5-81
title: Resolve the wallet chat link and its trust from verified records
phase: 5
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P5-01, P5-12, P5-21, P5-22]
allowed_paths:
  - packages/sync-core/src/sync/linked-chat.ts
  - packages/sync-core/test/linked-chat.test.ts
  - packages/sync-core/test/e2e/linked-chat.test.ts
allow_protected: []
verify:
  - test -s packages/sync-core/test/linked-chat.test.ts && test -s packages/sync-core/test/e2e/linked-chat.test.ts
  - pnpm -F @moneta/sync-core exec vitest run test/linked-chat.test.ts test/e2e/linked-chat.test.ts --passWithNoTests=false
  - pnpm -F @moneta/sync-core typecheck
max_diff_lines: 700
roadmap: []
claimed_by: claude-sonnet-5-6
branch: task/P5-81-linked-chat-trust
attempts: 0
---

## Goal

Decide which chat a wallet names, whether to trust the link, and when to warn W24.

## Context

- `docs/spaces.md` § The wallet's chat (`linked_chat`), rules 1, 2 and 5
- `docs/client-verification.md` § Warning catalogue (W24)
- Logs of P5-21 and P5-22

## Requirements

1. `resolveChatLink` takes the wallet's applied state and winning verified `linked_chat` records plus, per named chat, its applied state and verified record kinds. It has no `parentSpaceId` input.
2. A record is live when its winning verified copy is not a deletion. Return `none`, `trusted`, `untrusted` or `conflict` (two live records naming different chats), with the chat ids.
3. Trusted only if the author is `admin` in the wallet and in the chat, the chat's genesis is applied and it holds no verified `ledger`-only or `personal`-only record.
4. `chatLinkWarnings` returns W24 "can still read" for each user an applied wallet transition removed who is still a member of a named chat.

- Keep exports internal to sync-core until P5-58 publishes them through `src/index.ts`.
- Validate inputs with Zod; cryptography only through `@moneta/crypto`; no keys, payloads or ciphertext in logs.

## Acceptance criteria

- [x] One failing case per trust condition: author not wallet admin, not chat admin, genesis not applied, chat holding a `transaction`, chat holding a `contact`.
- [x] A deleted link is `none`; an unverified or losing copy naming another chat changes nothing; two live links naming different chats are `conflict` with each still judged for trust.
- [x] A removed wallet member still in the chat yields W24; a chat member who was never in the wallet does not.
- [x] e2e: from genuine signed wallet and chat spaces through replay and payload reading to the verdict.
- [x] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-81-linked-chat-trust.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 1, read side.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

Added `sync/linked-chat.ts` (not exported from `src/index.ts`): `resolveChatLink`, `chatLinkWarnings` and
`verifiedKind`, with unit and e2e tests. Source is 184 lines; the rest of the diff is tests, so
`max_diff_lines` is 700 (authorised by the orchestrator for test-only growth). 43 hand mutations of the
conditions are all killed.

For P5-82 and P5-58: `records` is every authenticated copy of each `linked_chat` record id with its
`readPayload` result (the function picks the winner); `chats` is keyed by chat id, its `state` the applied
state (absent until applied) and its `kinds` from `verifiedKind`. `trusted`, `chats[].trusted` and
`recordIds` are per named chat. W24 `userId` is `userId:serverName`.

Readings made here, all changeable later:

- A winning version by a non-admin of the wallet names no chat (rule 8), so the status is `none` and the
  record id is in `ignoredRecordIds`; `untrusted` means a wallet admin's link that fails a chat condition.
- One chat named by two live records is trusted only if each record's author qualifies.
- A record under `HK` is ignored, deletions included: `linked_chat` is only ever under `EK`.
- `kinds` is an allow-list (`message`, `checkpoint`, keyring kinds); any other kind disqualifies the chat.
  `ChatEvidence` also carries `usedAsWalletOrPersonal` (rule 2), and the wallet never names itself.
- `verifiedKind` reads a record under all three space kinds: the pinned kind comes from the server, and
  `readPayload` under `chat` would reject a ledger record instead of showing what the space holds.
- W24 is also returned for a named chat whose applied state is unknown (it cannot be shown that the
  removed user is out of it), and for untrusted chats.
- With `ignoredRecordIds`, each removal also gets the W24 form with no `chatId` and the hinted candidates.
  A user removed and re-added is not warned about.

Not covered, for the Planner:

- Rule 8 held links (`held_links`, EC-226) are in no ticket: a device that held a trusted link gets
  `none` here after a non-admin change, and must still use the held chat for removals.
- A deletion carries no kind. A device that holds no other verified copy of the record cannot tell a
  non-admin's deletion of the link from any other deletion, so it cannot raise rule 8's warning.
- A from-join wallet member sees only removals in the states it holds.

Reviewer: look at the unknown-state W24 and at where `kinds` comes from.

### 2026-12-24 — Claude Opus 5.6 (orchestrator) — Reviewer: APPROVE (dc59b9a)

Stand-in for Codex, same vendor, allowed by the human for now. Matches docs/spaces.md § The wallet's chat, rules 1, 2, 5 and 8: the server's hint never makes a link, both admin roles and the kinds of the chat are checked, a non-admin's version names nothing and is reported. W24 on an unknown chat state is accepted, as it warns too much rather than too little. Held links (rule 8) are P5-87.
