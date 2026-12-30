---
id: P5-98
title: Spec device ids derived from the user and the device key
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-89]
allowed_paths:
  - docs/crypto-spec.md
  - docs/client-verification.md
  - docs/client-api.md
  - docs/identity-and-auth.md
allow_protected:
  - docs/crypto-spec.md
  - docs/client-verification.md
  - docs/client-api.md
  - docs/identity-and-auth.md
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 140
roadmap: []
claimed_by: codex
branch: task/P5-98-spec-device-ids
attempts: 0
---

## Goal

Nobody can publish a certificate that carries another user's device id (EC-365).

## Context

- `docs/crypto-spec.md` § Keys (device certificate), § Encodings (`device_id`), § Device revocation
- `docs/client-verification.md` § Record pipeline step 2 and the warnings; `docs/client-api.md` (device certificates, directory)
- `tasks/EDGE-CASES.md` EC-365; `tasks/QUESTIONS.md` P5-98

## Requirements

1. `device_id` is the first 128 bits of `SHA-256(lp("moneta:device-id:v1", server_name, user_id, dsk_pub))`, using the existing `lp`
   and field encodings, with the version and variant bits of a UUIDv8 set. Write the exact bytes and bit positions.
2. A client computes it when it admits a certificate and refuses one that does not match, before it is stored or used, with a named
   reason. The server makes the same check when a certificate is registered; clients never rely on that.
3. State what stays: field layout, AAD, certificate signature, one key per device, so a new key is a new device; a UMK rotation re-signs
   the same id. State why 122 bits are enough here, against a chosen target and against two keys of one attacker.
4. The frozen vectors keep their UUIDv7 ids: the check belongs to admission, not to the codecs or signature checks they exercise.
   Say so where the vectors are described. New known-answer vectors for the derivation come with the code ticket.
5. If a flow needs the id before the key or the user id exists (login, registration, device link, recovery), set `blocked` and name it.
6. Change no other rule.

## Acceptance criteria

- [x] Each rule is written once and linked from the others
- [x] The Log lists every flow that creates a device id, with the point where key and user id are known
- [x] The Log lists the code that must change, with files, for the follow-up tickets
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-98-spec-device-ids.md` passes

## Out of scope

- Code, existing tests and the frozen vectors.

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

Decided with a second opinion from ChatGPT, see `tasks/QUESTIONS.md`.

### 2026-12-30 — Codex — Executor

Specified UUIDv8 derivation and admission in crypto-spec, linked from API, auth and verification.
Chose `device_id_mismatch` for certificate rejection. Existing API and record errors stand.
No flow needs the ID early. The DPoP DSK precedes registration and login (including SSO).
Direct registration supplies userId at session issuance, pending registration at subsequent login.
First upload and recovery (phrase or escrow) have the session userId and proof key before signing.
Link uses the logged-in owner's userId and the new DSK received over the channel before signing.
Re-enrolment uses these same paths. Resume and UMK rotation retain the ID.
Follow-ups (paths relative to each package's src unless noted):

- crypto: identity.ts, index.ts (derive, export, add separate known answers), inbox.ts (device UUID).
- schema: identity.ts, envelope.ts. Regenerate spec/client-api.v1.openapi.json and affected schemas.
- sync-core: client/{recovery,device-link}.ts, sync/directory.ts, local/certificate-store.ts for creation and admission.
  Separate device validation from record IDs in sync/{apply-records,obligations}.ts.
- apps/cli/src/dispatch.ts, apps/demo/src/flow.ts and affected fixtures need derived IDs or updated validation.
- API: check before storage calls in future handlers for protocol/{devices,keys}.ts,
  ahead of apps/api/src/storage/{memory,postgres}/{devices,keys}.ts.

Docs only, no executable branches to mutate. Frozen vectors unchanged. Full gate left to committer.

### 2026-12-30 — Claude Opus 5.6 — Review: APPROVE

Bytes and bit positions are exact, the rule is written once, and admission stays apart from the frozen codecs. An owner who makes two own
keys share an id only hits the existing conflict rule. A device can pick a low id to win ties, as it could before. The code follows in
its own tickets.
