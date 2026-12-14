# Open questions for the human

Questions that block tickets. Answer in chat (e.g. "Q3: B"). The answer is then written into the
spec or ticket it concerns, and the question is moved to **Answered** with the date. Each question
gives a recommendation; "OK" means accept it.

## Open

### Q12 — Member cap for chat spaces

Q5 set 5 devices per user and 6 users per shared wallet, so a ledger space has at most 30 devices
and `seen` can list every device (no separate cap). Chat spaces (group chats) are not wallets.

- **A (recommended):** the same 6-user cap for every shared space in v1 (ledger and chat), so one
  rule covers `seen`, keyring size and HPKE fan-out; raise it later with a protocol version.
- B: chat spaces up to N users (give N); `seen` in chat lists the 30 most recently active devices.

## Answered

### Q1 — 2026-12-14: A

1b proceeds before the 1a spike. P1b-04 uses Q8's default and is amended if 1a finds otherwise.

### Q2 — 2026-12-14: A

P2b-01 and P2b-02 run now as schema-only exceptions; set to `todo`.

### Q3 — 2026-12-14: A, plus a client setting

Trial decryption, no marker. A record whose signature verifies but which the reader cannot decrypt
is "hidden from me"; a client setting chooses between hiding such records entirely and showing a
"hidden from me" placeholder.

### Q4 — 2026-12-14: 4a yes, 4b as recommended

### Q5 — 2026-12-14: yes; 5b replaced by product caps; 5c as recommended

At most 5 devices per user and 6 users per shared wallet. `seen` lists every device of the space
(≤ 30) instead of a cap. Chat spaces: see Q12.

### Q6 — 2026-12-14: escrow password ≥ 8 characters; Argon2id per OWASP

- 6a: the escrow secret is a password of at least 8 characters (no digit-only PIN). It is not the
  login password (INVARIANT #11): the client refuses an escrow password equal to it.
- 6b: OWASP Password Storage Cheat Sheet minimum, `m = 19456 KiB (19 MiB), t = 2, p = 1`.

### Q7 — 2026-12-14: A

HPKE composed from `@noble/*`, checked against the RFC 9180 vectors.

### Q8 — 2026-12-14: raw `r || s`, 64 bytes

### Q9 — 2026-12-14: OK

### Q10 — 2026-12-14: yes

`apps/cli` added to `docs/architecture.md` Components and `AGENTS.md` Context.

### Q11 — 2026-12-14: OK

P0-01 and P0-02 merged into `main`. P1b-02 waits for a different-vendor review and the human's OK.
