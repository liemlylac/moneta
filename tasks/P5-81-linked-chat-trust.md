---
id: P5-81
title: Resolve the wallet chat link and its trust from verified records
phase: 5
status: in-progress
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
max_diff_lines: 400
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

- [ ] One failing case per trust condition: author not wallet admin, not chat admin, genesis not applied, chat holding a `transaction`, chat holding a `contact`.
- [ ] A deleted link is `none`; an unverified or losing copy naming another chat changes nothing; two live links naming different chats are `conflict` with each still judged for trust.
- [ ] A removed wallet member still in the chat yields W24; a chat member who was never in the wallet does not.
- [ ] e2e: from genuine signed wallet and chat spaces through replay and payload reading to the verdict.
- [ ] Unit-test every new or changed exported function, guard and schema, including failure paths.
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-81-linked-chat-trust.md` passes.

## Out of scope

- Server implementation, UI, new endpoints or record kinds, changes to existing tests, specs or vectors.

## Open questions

_None._

## Log

### 2026-12-22 — Claude — Planner (review round 1)

Finding 1, read side.
