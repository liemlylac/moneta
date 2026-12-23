---
id: P3-35b
title: Spaces port and the atomic transition step of the space commit (memory + conformance)
phase: 3
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: [P3-35]
allowed_paths:
  - apps/api/src/storage/ports/records.ts
  - apps/api/src/storage/ports/spaces.ts
  - apps/api/src/storage/storage.ts
  - apps/api/src/storage/memory/records.ts
  - apps/api/src/storage/memory/spaces.ts
  - apps/api/src/storage/memory/index.ts
  - apps/api/test/storage/conformance/spaces.ts
  - apps/api/test/storage/memory-spaces.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-spaces.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match exec vitest run test/storage/memory-records.test.ts --passWithNoTests=false
  - pnpm -F @moneta/api --fail-if-no-match typecheck
  - pnpm lint
max_diff_lines: 750
roadmap: []
claimed_by: codex
branch: task/P3-35b-ports-spaces-transition-commit
attempts: 0
---

## Goal

One atomic space-partition operation checks the tip the caller decided against, allocates `seq`,
stores the batch, applies the winning transition (epoch, members) and writes its outbox entries, so
membership can never disagree with the stored records.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #14, #22, #27
- `docs/sync-protocol.md` § Push (tip, competitors, transition batches), § Before genesis
- `docs/server.md` § Storage ports (rules 2 and 3: CAS, outbox with the authoritative write)
- `apps/api/src/storage/ports/records.ts`, `memory/records.ts` (P3-35), `ports/outbox.ts` (P3-31)

## Requirements

1. `Records.commit` gains `transition?: { epoch, members }` (`members` = the transition's `sealed`
   list: user, server, role). It is checked under the same `expectedRevision` as the items and applied
   in the same atomic unit: epoch 0 only together with `create`; `current + 1` replaces epoch and
   members and bumps the revision; `current` (a competitor at the tip's epoch) stores the items and
   changes neither, the lowest `seq` having already won; any other epoch is a `conflict` and nothing
   is written. A transition commit implies `requireAll`. The epoch never decreases. Before any of these checks,
   and before the revision check: when every item is an exact retry (P3-35), the stored outcomes are
   returned and `transition` and `create` are ignored, so a retried genesis or an old transition is
   answered as the first time.
2. The same unit appends one outbox entry per member added, removed or changed (`OutboxWriter`).
3. `Spaces` port: `get(spaceId)` → `{ revision, epoch, kind, parentSpaceId?, members }` read as one
   consistent snapshot. There is no other write to epoch or members.
4. The memory adapter takes an internal test hook `onStep(step)` with the steps `seq_allocated`,
   `items_stored`, `transition_applied`, `before_outbox`; a throw at any step leaves no trace. The
   conformance harness receives the hook from the adapter under test.

## Acceptance criteria

- [x] Two competing transitions into the same next epoch from one revision: one commits, one is
      `stale`; re-submitted against the new revision it is stored and changes neither epoch nor
      members; both submission orders are tested and both run concurrently
- [x] A stale decision: an ordinary push decided before a member removal gets `stale` and stores
      nothing
- [x] A transition with a refused item writes nothing (records, epoch, members, outbox)
- [x] Failure injected at each step: no row, stub, refusal, `seq`, revision, member or outbox change,
      and the same commit succeeds afterwards
- [x] The exact retry of a genesis batch, and of a transition after a later epoch was applied, returns
      the first outcomes and writes nothing (`docs/sync-protocol.md` § Before genesis)
- [x] One outbox entry per changed member, none for unchanged members or competitors
- [x] Every export of this ticket has a test, failure paths included
- [x] `scripts/ai/gate.sh tasks/P3-35b-ports-spaces-transition-commit.md` passes

## Out of scope

- Signature, role and keyring checks (3f); the outbox consumer; Postgres (P3-38b)

## Open questions

_None._

## Log

### 2026-12-22 — Claude Sonnet 5.6 — Planner (review round 2)

Split out of P3-35 for review finding 3 (atomic tip check, batch, transition and outbox).

### 2026-12-22 — Claude Opus 5.6 — Planner (review round 3)

Edge case E1 of round 3: exact retries are answered before the epoch and revision rules.

### 2026-12-23 — Claude Sonnet 5.6 — Executor

No await precedes publication. Outbox: space partition, `space_member`, `role: null` = removed. No
library comparison. Readings: a `refused_stub` item refuses a transition; a second genesis is
refused; `create` alone stays allowed; exact retries precede the revision check; bad input throws.

### 2026-12-23 — Codex — Reviewer: CHANGES REQUESTED (3bd3d31)

1. Blocker: a rejected outbox append leaves records and members committed, and the retry loses the event.
2. Blocker: accepted transition records can be replaced when the caller omits `immutable`.
   3–4. Tests miss lost rows, multi-item retries, partial matches and `seq` use on rejection.
   5–6. Edge cases: the concurrent test assumes the first call wins; `create` alone makes an unusable space.

### 2026-12-23 — Claude Opus 5.6 — Planner (autonomous decision)

Small. Fix 1–5. The port itself makes every item of an accepted transition immutable. `create` without a
transition stays an internal step (the push endpoint always passes genesis). The port throws when an item's
epoch differs from the transition's; keyring, role and member-count checks belong to 3f, which also stores
refused stubs with an ordinary commit. `max_diff_lines` 750 for the added tests.

### 2026-12-23 — Executor (review fixes)

Read AGENTS.md #14, #22 and #27, docs/ai-workflow.md § Session protocol, tasks/README.md, docs/sync-protocol.md §§ Before genesis and Push, docs/crypto-spec.md § Keyring and epochs, and docs/server.md § Storage ports. Exact retries precede the transition checks. Outbox IDs are assigned at publication so a failed batch consumes none.

The gate passed scope, typecheck, lint, formatting and both storage suites. Only these existing tests hit `listen EPERM` on `127.0.0.1` (zero counted attempts):

- errors.test.ts — cuts a started response and logs the exception
- outbound/client.test.ts — refuses host and path before DNS or sockets, and validates a hostname once per connection
- outbound/client.test.ts — returns redirects, enforces the byte cap and times out only the affected host
- outbound/client.test.ts — uses the default 1 MiB cap, backs off on non-2xx, and destroys each dispatcher
- outbound/client.test.ts — validates a CONNECT method before resolving and does not back off on invalid input
- outbound/client.test.ts — counts outcomes with the matched entry and sends nothing to the log sink
- outbound/proxy.test.ts — pins CONNECT to a checked address, keeps TLS on the original name and checks DNS again on a new call
- outbound/proxy.test.ts — rejects private destinations on both routes and rejects a blocked proxy itself
- outbound/proxy.test.ts — bypasses the proxy for no_proxy and pins the proxy hostname with injected DNS
- outbound/proxy.test.ts — aborts a response that drips bytes beyond the deadline through direct and proxy transports

### 2026-12-23 — Claude Sonnet 5.6 — Reviewer: APPROVE (53a118f)

Round 1 findings are fixed. Test gaps E1 to E5 are carried into P3-38b.
