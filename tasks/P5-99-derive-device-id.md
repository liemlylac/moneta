---
id: P5-99
title: Derive device ids in the crypto package and accept them in the schemas
phase: 5
status: in-progress
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-98]
allowed_paths:
  - packages/crypto/src/device-id.ts
  - packages/crypto/src/index.ts
  - packages/crypto/src/inbox.ts
  - packages/crypto/test/device-id.test.ts
  - packages/crypto/test/device-id-vectors.json
  - packages/crypto/test/crypto-surface.test.ts
  - packages/schema/src/identity.ts
  - packages/schema/src/envelope.ts
  - packages/schema/test/device-id.test.ts
  - spec/
allow_protected:
  - packages/crypto/test/crypto-surface.test.ts
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json packages/crypto/test/vectors.json
  - pnpm -F @moneta/crypto exec vitest run --passWithNoTests=false
  - pnpm -F @moneta/schema exec vitest run --passWithNoTests=false
  - pnpm typecheck
max_diff_lines: 400
roadmap: []
claimed_by: codex
branch: task/P5-99-derive-device-id
attempts: 0
---

## Goal

One function derives a device id, one checks it, and every schema accepts such an id.

## Context

- `docs/crypto-spec.md` § Device ID, § Field types; Log of `P5-98`
- `packages/crypto/src/encoding.ts` (`lp`), `identity.ts`; `packages/schema/src/identity.ts`, `envelope.ts`

## Requirements

1. `deriveDeviceId(user, dskPub)` and `deviceIdMatches(cert)` in `packages/crypto`, exactly as the spec. Inputs in a wrong form throw or
   give `false`, never an id.
2. Device id fields accept UUIDv8 and still UUIDv7, because the frozen vectors and records use v7; record and space ids stay v7 only.
   Do not make codecs, signature checks or `verifyLiveDeviceCert` call the new check: admission does (P5-100).
3. Known answers in `device-id-vectors.json`, computed by an independent method (for example Python `hashlib`), with the script or
   command in the Log. Include a non-ASCII-free edge: the longest and shortest legal names.
4. Regenerate the published schemas under `spec/` if they change, with the repo's script.
5. `crypto-surface.test.ts` changes only by the new exports.

## Acceptance criteria

- [ ] Changing one byte of any input changes the id; version and variant bits are always set
- [ ] A v8 record id or space id is refused, a v8 device id is accepted in every place that carries one
- [ ] Both frozen vector files are unchanged and pass
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-99-derive-device-id.md` passes

## Out of scope

- Admission in clients (P5-100) and the server check (the key and device handlers of Phase 3).

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

First code ticket of EC-365.
