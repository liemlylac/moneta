---
id: P2b-07
title: Zod schemas for signed identity objects, backup blob and personal-space kinds
phase: 2b
status: done
size: M
risk: medium
tier: B
human_review: optional
depends_on: [P2b-04, P2b-06]
allowed_paths:
  - packages/schema/src/identity.ts
  - packages/schema/src/index.ts
  - packages/schema/test/identity.test.ts
  - packages/schema/test/e2e/identity-roundtrip.test.ts
allow_protected: []
verify:
  - pnpm -F @moneta/schema exec vitest run test/identity.test.ts test/e2e/identity-roundtrip.test.ts --passWithNoTests=false
  - pnpm -F @moneta/schema typecheck
max_diff_lines: 420
roadmap:
  - Inner record, membership/keyring record kinds, device cert, backup blob schemas
claimed_by: codex
branch: task/P2b-07-schema-identity-objects
attempts: 0
---

## Goal

The objects a client receives from the key directory and from its personal space — device
certificates, UEK bindings, device revocations, UMK rotations, cross-signatures, handle claims —
and the stored `backup_blob` / escrow cloud value have one Zod definition, shared by `apps/api`
and every client. Completes the first Phase 2b ROADMAP item with P2b-06.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS #12, #13, #15, #16, #27; Code conventions
- `docs/crypto-spec.md` § Device certificate, § Device revocation, § Cross-signing,
  § Recovery key, § Recovery-key escrow, § Handle claims, § Encodings (Field types, Composition
  version-marker table, Signed objects, JSON forms), § Record kinds
- `packages/crypto/src/identity.ts` (`DeviceCert`, `UekBinding`, `CrossSign`, `HandleClaim`,
  their codecs), `revocation.ts`, `recovery.ts`, `escrow.ts` (sizes, version bytes)
- `packages/schema/src/encoding.ts` (from P2b-06), `packages/schema/src/payload.ts`,
  `packages/schema/src/username.ts`

## Requirements

1. `src/identity.ts`, each in the JSON form of crypto-spec § JSON forms:
   - objects `DeviceCert` (`securityLevel` enum of the five levels; `dskPub` 65 bytes starting
     `0x04`; `createdAt` `time`), `UekBinding` (`uekPub` 32), `DeviceRevocation` (`reason`
     `retired` | `compromised`, `revokedAt`, `cutoffs: [{ spaceId, devSeq }]` with unique
     `spaceId`), `UmkRotation` (three 32-byte keys), `CrossSign` (`umkPub` 32), `HandleClaim`
     (`username` must already be normalised: `Username` from `username.ts` and equal to its
     input);
   - their signed wrappers in the one shape P2b-04 chose (Ed25519 signatures 64 bytes; two for
     `UmkRotation`);
   - `BackupBlob`: base64url of exactly 113 bytes whose first byte is `0x02`;
   - `EscrowCloudValue`: `{ v: 2, saltE (16 bytes), escrowBlob (57 bytes, first byte 0x02) }`;
   - personal-space payloads `CrossSignPayload`, `DeviceRevocationPayload` (and
     `UmkRotationPayload` if crypto-spec § Record kinds lists it), with a `kind` literal.
2. A version marker that is not the one this code knows (`0x03` blob byte, `v: 3`) is rejected
   with a distinct, testable issue message (`unsupported version`), not a generic length error,
   so a client can tell "newer app needed" from "corrupt" (P1b-31 principle).
3. Export through `src/index.ts`.
4. `test/e2e/identity-roundtrip.test.ts`: sign a device certificate, a cross-signature and a
   handle claim with `@moneta/crypto` (`generateUserKeys`, `signObject`, the codecs), put them in
   their JSON form with `toBase64url`, parse with the signed-wrapper schemas, decode, and check
   `verifyObject` returns `{ ok: true }`; a JSON form with one flipped signature character still
   parses but fails `verifyObject` (schema checks shape, crypto checks the signature).

## Acceptance criteria

- [x] Unit tests for every export, valid cases and failure paths: wrong key lengths, `dskPub`
      not starting `0x04`, unknown `securityLevel` / `reason`, duplicate cutoff `spaceId`,
      un-normalised `username`, signature of 63 bytes, unknown keys, backup blob of 112 bytes,
      blob byte `0x03` and `v: 3` (the `unsupported version` message)
- [x] The e2e round trip passes and fails if a signed-wrapper schema is replaced by `z.unknown()`
- [x] `GATE_BASE=develop scripts/ai/gate.sh tasks/P2b-07-schema-identity-objects.md` passes
- [x] ROADMAP item "Inner record, membership/keyring record kinds, device cert, backup blob
      schemas" ticked in the same commit

## Out of scope

- Key-directory endpoint DTOs (P2b-12), `packages/crypto` changes, the pickle format (never
  leaves the device).

## Open questions

_None._

## Log

### 2026-12-22 — Claude Opus 5.5 — Planner

Created from ROADMAP Phase 2b. Sizes from crypto-spec: backup blob 1 + 24 + lp(32, 32) + 16 =
113 bytes; escrow blob 1 + 24 + 16 + 16 = 57 bytes.

### 2026-12-22 — Executor

Added strict schemas and inferred types for six identity objects, their signed wrappers, three
personal payloads and both recovery formats. Ticked the shared ROADMAP item after P2b-06.

Readings for review:

- Crypto-spec § Field types and spaces.md require lowercase UUIDv7 device and space IDs.
  Signed server names use lowercase host labels and omit port 443.
- § JSON forms allows zero for a cutoff and safe nonnegative millisecond times. Handle claims
  must already equal the validated username. The rotation codec requires distinct old and new UMKs.
- § Signed objects and § Record kinds put both rotation signatures under signatures and the
  personal kind alongside the wrapper. Signature verification stays in crypto.
- § Composition and § JSON forms give v2 sizes of 113 and 57 bytes. Check the marker before
  applying those sizes so a future format with a different size reports unsupported version.

All eight targeted tests passed. Substituting z.unknown() for the three wrappers in the e2e
calls failed all three truncated-signature checks. Restored the schemas and confirmed the full
gate passed against develop on the first run.

### 2026-12-22 — Claude Sonnet 5.6 — Reviewer

APPROVE at `5a11259`; orchestrator confirmed. Gate passes, sizes and fields match crypto-spec and
crypto, real backup and escrow output parses. Edge cases: EC-145..EC-147.
