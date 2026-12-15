# Open questions for the human

Questions that block tickets. Answer in chat (e.g. "Q3: B"). The answer is then written into the
spec or ticket it concerns, and the question is moved to **Answered** with the date. Each question
gives a recommendation; "OK" means accept it.

## Open

### Q13 — Chat message time (blocks a follow-up to P2b-02)

`MessagePayload` has no time field, so a chat client could only show the server's `updated_at`,
which the server controls. Recommendation **A**: add `sentAt` (integer ms, set by the author, inside
the signed ciphertext); show `sentAt`; keep display order by `seq`; badge a message whose `sentAt`
differs from the server's receive time by more than 10 minutes. **B**: show the server time and
label it as server time.

### Q14 — An invariant for the trust model (AGENTS.md)

Recommendation: add INVARIANT #27 — "A client acts only on data it has verified: a record that fails
verification never reaches a derived table, never replaces a verified record and never stalls sync;
server-asserted values (member list, timestamps, presence) are hints, never decisions." **OK** to
add it, or keep the rule only in `docs/client-verification.md`?

### Q15 — Severity choices in the warning catalogue

`docs/client-verification.md` picks a severity for each warning W1–W12 (blocking only for W1b, W2,
W5b on write and W7). Recommendation: **OK** as written; change any you want stricter or softer.

## Answered

### Q12 — 2026-12-15: A

The 6-user cap applies to every shared space in v1 (`ledger` and `chat`); written into `spaces.md`
under P1b-01.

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
