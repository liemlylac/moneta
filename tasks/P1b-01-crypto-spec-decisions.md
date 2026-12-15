---
id: P1b-01
title: Settle every open (1b) point in the crypto spec
phase: 1b
status: done
size: M
risk: high
tier: A
human_review: required
depends_on: []
allowed_paths:
  - docs/*
  - AGENTS.md
  - ROADMAP.md
  - README.md
  - moneta.example.yaml
  - tasks/QUESTIONS.md
allow_protected:
  - AGENTS.md
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/identity-and-auth.md
  - docs/architecture.md
  - docs/spaces.md
  - docs/server.md
  - docs/configuration.md
verify:
  - pnpm format:check
max_diff_lines: 600
roadmap:
  - Spec decisions above accepted or amended in `docs/crypto-spec.md`
claimed_by: Claude Opus 5.5
branch: task/P1b-01-crypto-spec-decisions
attempts: 0
---

## Goal

Every _(1b)_ open point and every _pending review_ proposal in the specs is decided and written
down, so the code tickets that follow never guess and `vectors-v2.json` freezes a complete contract.

## Context

Read before starting:

- `AGENTS.md` — INVARIANTS (always)
- `docs/crypto-spec.md` (all of it; search for `(1b)` and `pending review`)
- `docs/sync-protocol.md` § Conflicts
- `docs/identity-and-auth.md` § Devices
- `docs/architecture.md` § Threat model
- `spikes/1a-hardware-keys/REPORT.md` if P1a-01 is done

## Requirements

Decide and write into the specs, each as a short normative paragraph:

1. Record key class: plaintext `key_class` in the AAD vs trial decryption with a signed hint.
2. Device revocation proposal: accept / amend; whether one rotation from a verified contact
   is non-blocking; encoding.
3. Withholding proposal: accept / amend; `version` + `dev_seq` columns, stubs, `seen` cap,
   checkpoint cadence, purge-horizon rule.
4. Escrow PIN: OPAQUE key-stretching function, Argon2id parameters, PIN/passphrase policy.
5. Byte encodings: `lp()`, device cert, handle claim, cross-signature, keyring records,
   HPKE `info`, SAS derivation and emoji/digit encoding, QR payloads, pickle format.
6. HPKE implementation: an audited library or a composition of `@noble/*` checked against the
   RFC 9180 test vectors.
7. Signature encoding for ES256 from hardware (DER vs raw), per the 1a report.
   Remove each _(1b)_ / _pending review_ marker it resolves.

## Acceptance criteria

- [x] No `(1b)` or `pending review` marker remains in `docs/`, or each remaining one names the
      ticket that resolves it
- [ ] The human approved the diff (this ticket is `human_review: required`)
- [ ] `scripts/ai/gate.sh tasks/P1b-01-crypto-spec-decisions.md` passes

## Out of scope

- Writing code
- Changing INVARIANTS in `AGENTS.md` (separate ticket if needed)

## Open questions

Each decision needs the human's approval. Drafted with options and recommendations in
`tasks/QUESTIONS.md` Q3–Q9 (and Q1 for the 1a dependency). Once answered, set `todo`.

## Log

### 2026-12-13 — Claude — Planner

Created from ROADMAP v2 (Phase 1b).

### 2026-12-14 — Claude Opus 5.5 — Planner

Blocked on the human's answers to `tasks/QUESTIONS.md` Q3–Q9.

### 2026-12-14 — Claude Opus 5.5 — Executor

Wrote the human's answers (`tasks/QUESTIONS.md` Q3–Q9, 2026-12-14) into the specs:

- `crypto-spec.md`: trial decryption with a "hidden from me" case; revocation and UMK rotation
  accepted (one rotation = notice + drop to pinned); withholding rules adopted with `version` /
  `dev_seq` envelope columns, `record_stubs`, `seen` over every device (caps), checkpoint `floors`
  as the purge-horizon rule; escrow password ≥ 8 characters, Argon2id OWASP minimum
  (19456 KiB, t = 2, p = 1) for escrow and OPAQUE; new § Encodings (field types, `lp`/`enc`,
  signed objects, SAS with emoji table, QR payloads, link channel, pickle, AEAD blob format).
- Decisions taken while writing encodings, not asked explicitly — reviewer please check:
  - `epoch` records are encrypted under a public `K_pub = HKDF(space_id)` so the envelope stays
    uniform;
  - one fixed 65-byte bundle (`flags ‖ EK ‖ HK|zeros`) per recipient, so the server cannot tell
    from-join members;
  - `device_id` is a client UUIDv7 and `author_device_id` becomes `uuid`;
  - `version` and `authorDeviceId` leave `inner` (now in the AAD);
  - labels added to the backup, escrow and file-key AADs; stored blobs start with a version byte.
- Product caps (Q5, Q12): 5 devices per user, 6 users per shared space.
- Planner: added `AGENTS.md` (INVARIANT #4 AAD and #16 wording follow the accepted Q5/Q6),
  `ROADMAP.md`, `README.md` and `moneta.example.yaml` (escrow keys renamed) to the allowed paths.
- Q12 answered 2026-12-15 (A): the 6-user cap covers chat spaces too; no open point remains.
- 2026-12-15: Merged into `main`. The human waived the different-vendor review for this ticket (no other vendor available yet).
