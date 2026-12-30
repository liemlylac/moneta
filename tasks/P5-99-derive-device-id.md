---
id: P5-99
title: Derive device ids in the crypto package and accept them in the schemas
phase: 5
status: review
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
  - spec/client-api.v1.openapi.json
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

- [x] Changing one byte of any input changes the id; version and variant bits are always set
- [x] A v8 record id or space id is refused, a v8 device id is accepted in every place that carries one
- [ ] Both frozen vector files are unchanged and pass
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-99-derive-device-id.md` passes

## Out of scope

- Admission in clients (P5-100) and the server check (the key and device handlers of Phase 3).

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

First code ticket of EC-365.

### 2026-12-30 — Codex — Executor

Added UUIDv8 derivation and matching, including P-256 point validation. Admission stays separate.
Used certificate schema limits (1–255 ASCII characters, labels ≤63), including an IDNA A-label.
Device fields accept v7/v8. Record, space and inbox transaction fields retain v7.
Regenerated OpenAPI. Narrowed spec/ to the exact output because scope rejected the directory entry.
Independent Python known answers using P-256 generator G, for each JSON row r:

```python
import hashlib, uuid
f = [b'moneta:device-id:v1', r['serverName'].encode(), r['userId'].encode(), bytes.fromhex(r['dskPub'])]
b = bytearray(hashlib.sha256(b''.join(len(x).to_bytes(4,'big')+x for x in f)).digest()[:16])
b[6], b[8] = 128 | (b[6] & 15), 128 | (b[8] & 63)
r['deviceId'] = str(uuid.UUID(bytes=bytes(b)))
```

Tests caught changed label, swapped fields, wrong variant mask, v7-only devices and v8 spaces. Restored all.
check.py passed (725 crypto, 259 schema). Full gate deferred due to 35 socket-dependent API/web tests.
Frozen paths match develop. V2 passed. Legacy vectors.json is absent on both branches, so left that box open.

### 2026-12-30 — Claude Opus 5.6 — Review: APPROVE

Recomputed the three known answers with a separate Python run: equal. The `spec/` path now names the one generated file; accepted. The
"both frozen files" box: only `vectors-v2.json` exists on develop, and it is unchanged. Remaining v7-only device ids sit in
`apps/cli/src/dispatch.ts`, `apps/demo/src/flow.ts`, `client/recovery.ts` and `client/device-link.ts`, all in P5-100.
