---
id: P2b-16
title: Upgrade to Zod 4, add the LICENSE file and the reuse policy
phase: 2b
status: in-progress
size: S
risk: medium
tier: B
human_review: optional
depends_on: [P2b-06, P2b-07, P2b-09]
allowed_paths:
  - LICENSE
  - packages/schema/package.json
  - packages/schema/src/envelope.ts
  - packages/schema/src/identity.ts
  - packages/schema/src/payload.ts
  - packages/schema/src/record.ts
  - packages/schema/test/device-counters.test.ts
  - apps/demo/package.json
  - pnpm-lock.yaml
  - tasks/P1a-01-hardware-key-spike.md
  - tasks/P2b-15-spec-v1-draft.md
  - tasks/P3-26-outbound-allowlist.md
  - tasks/P3-27-outbound-client.md
  - tasks/P4-04-platform-keystores-deferred.md
allow_protected:
  - AGENTS.md
  - docs/architecture.md
  - docs/reuse.md
  - packages/schema/test/identity.test.ts
verify:
  - pnpm install --frozen-lockfile
  - pnpm -F @moneta/schema exec vitest run test/device-counters.test.ts --passWithNoTests=false
  - test -f LICENSE
  - test -f docs/reuse.md
max_diff_lines: 450
roadmap: []
claimed_by: Claude Opus 5.6
branch: task/P2b-16-zod-4
attempts: 1
---

## Goal

Every workspace uses Zod 4 before `packages/protocol` adds its DTOs, because the OpenAPI generators
no longer support Zod 3 in their current releases. The repo has the MIT `LICENSE` its docs promise,
and a written policy for reusing open-source code.

## Context

- `AGENTS.md` — INVARIANTS #2, #5, #27; Code conventions
- `docs/crypto-spec.md` § Records (`seen`)
- `packages/schema/src/*`

## Requirements

1. `zod` `^4.6.7` in every workspace that uses it; no `zod/v3` import.
2. The schemas accept and reject the same inputs as under Zod 3.
3. `LICENSE` (MIT), `docs/reuse.md`, and pointers to it from `AGENTS.md` and `docs/architecture.md`.
4. OPAQUE on Hermes added to P1a-01; library notes added to the tickets that need them.

## Acceptance criteria

- [x] Existing schema and demo tests pass; the only test edit is a type name
- [x] A `__proto__` key in `seen` or `floors` is rejected, with a test
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-16-zod-4-and-reuse-policy.md` passes

## Out of scope

- Installing libraries no code uses yet: the ticket that first needs one installs it.

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.6 — Executor

Asked for by the human. Two breaks from Zod 3: `errorMap` is now `error`, and `z.record` drops a
`__proto__` key without an issue instead of rejecting the record. The second would hide part of a
signed payload, so `Seen` and `floors` check for it first. Found by running about 308,000 mutated
inputs through all 47 schemas under 3.25.76 and 4.6.7 (throwaway script).

Gate attempt 1 failed on lint only: `.safe()` (now part of `.int()`), `.datetime()` and `ZodTypeAny` are
deprecated in Zod 4. Replaced; in `identity.test.ts` that is one type annotation, no assertion.

Merge order: P3-17 adds `zod` `^3.23.0` to `apps/api` and also writes `pnpm-lock.yaml`. Whichever
merges second moves `apps/api` to `^4.6.7` and regenerates the lockfile with `pnpm install`.
