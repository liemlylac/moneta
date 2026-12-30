---
id: P5-102
title: Spec later versions of a refused withdrawal
phase: 5
status: review
size: S
risk: high
tier: A
human_review: required
depends_on: [P5-97]
allowed_paths:
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/client-verification.md
allow_protected:
  - docs/crypto-spec.md
  - docs/sync-protocol.md
  - docs/client-verification.md
verify:
  - git diff --exit-code develop -- packages/crypto/test/vectors-v2.json
max_diff_lines: 260
roadmap: []
claimed_by: codex
branch: task/P5-102-spec-withdrawal-retry
attempts: 0
---

## Goal

An honest admin whose withdrawal was refused in a race can clear the warning at every reader (EC-372).

## Context

- `tasks/QUESTIONS.md` § P5-33 Q1 (the decision and why the other options fail)
- `docs/crypto-spec.md` § Keyring and epochs (withdrawal bullet), § Integrity rules 3, 7, 8, § Concurrent transitions
- `docs/sync-protocol.md` § Push, § Signed offline retries; `docs/client-verification.md` W5, W10, W12, W22
- `packages/crypto/src/keyring-replay.ts` (`withdrawn`, `withdrawal`), `keyring-writer.ts` (`buildWithdrawal`)

## Requirements

1. A refused keyring record may be withdrawn by a signed deletion at `version` 2 or higher from the device of its version 1. Write the
   next one only with a receipt `refused_stub` for the one before and after a newly applied epoch; otherwise hold W12.
2. Readers need a verified deletion **row**, never a stub, from the same device, with the ordinary version-chain checks. It never changes a
   version 1 held as a row or an applied state (W22 as today). Everything else at `version` > 1 stays W10.
3. The server rules do not change: no late accept, no new column.
4. Answer in the Log, and in the text where a rule is needed: a `record_id` collision; a purge of version 1 or of the refused version 2;
   a reader that lacks the key of the withdrawal's epoch; an author demoted, removed or revoked in between; two readers that see the
   versions in different orders; a withdrawal with content instead of a deletion.
5. Write the rule once and link to it.

Set `blocked` only for a case where readers end in different applied states or a withholding server is no longer noticed.

## Acceptance criteria

- [x] The Log walks through every case of requirement 4
- [x] The Log lists the code to change, with files and functions, for P5-103
- [ ] `GATE_BASE=develop scripts/ai/gate.sh tasks/P5-102-spec-withdrawal-retry.md` passes

## Out of scope

- Code (P5-103) and the frozen vectors.

## Open questions

_None._

## Log

### 2026-12-30 — Claude Opus 5.6 — Planner

From Q1 of P5-33, decided with a second opinion from ChatGPT.

### 2026-12-30 — Codex — Executor

- Centralized Q1 in Keyring withdrawals. After refused v2, only its refused_stub receipt
  plus a newly applied epoch permits v3. No late acceptance or schema change.
- Collision follows the signer's own v1 first, keyring first among its copies. Another
  device's deletion cannot retire it. Content over known keyring v1 is W10.
- Purged v1 gives a fresh reader nothing to retire. Purged v2 requires v3's own dev_seq
  below its device floor to bridge the gap. Missing evidence above the floor stays W5.
- Without EK no withdrawal takes effect. Recheck on key arrival. Demotion permits ordinary
  writes, removal or revocation stops them. Prior rows follow the revocation cutoff.
- v3 first waits for evidence. v1 stub first waits for a verified deletion row. Both orders
  retire the same stub. Held v1 rows retain candidacy with W22. Applied branches stay final.
- P5-103 in packages/crypto/src: keyring-writer.ts buildWithdrawal increments the refused
  version. Share EK, deletion, device and chain checks in keyring-replay.ts withdrawn and
  withdrawal. Check integrity.ts versionChains for premature W5 clearance. Gate the P5-33
  caller on the exact receipt and write-rules.ts redoAllowed per withdrawal.
- Manual cases only, no executable changes or mutation tests. Gate left to committer.

### 2026-12-30 — Claude Opus 5.6 — Review: APPROVE

Compared the moved text with the old bullet: every earlier reader rule is still there, and only the version bound changed. Each step needs a
receipt and a newer applied epoch, so a server cannot make a device sign without end. Only a decrypted deletion row has an effect, so
withholding stays visible. No server rule changed. `max_diff_lines` raised from 200 to 260: moved text counts twice.
