# Edge cases backlog

Edge cases found while writing or reviewing the spec and code. They are written down here so they
are never lost, and they **do not block** a ticket or a demo. Decided by the human on 2026-12-18:
"note the edge cases; I need a demo as soon as possible".

## Rule for reviewers and the orchestrator

A review finding goes here instead of into a new CHANGES REQUESTED round when all of these hold:

- it breaks no INVARIANT in `AGENTS.md` and changes no frozen vector;
- it cannot cause silent data loss, a silent key leak to a removed member, or a client acting on
  unverified data (INVARIANT #27);
- the honest path still works, and the failure, if hit, is visible (a warning, a badge, a block).

Anything else stays a blocking finding. Each entry: ID, source (ticket / review round), the
scenario in one or two lines, the current behaviour, a proposed fix, and status (`open`,
`ticketed <ID>`, `fixed <ID>`, `accepted`).

## Keyring and epochs (P1b-27 … P1b-30)

| ID    | Source               | Scenario                                                                                                                                                                  | Current behaviour                                                        | Status          |
| ----- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------- |
| EC-01 | P1b-28 #5 (D-2)      | A malicious room admin freezes a space for the other members (invalid tip, competitor on a skipped branch)                                                                | W19 names the admin; recovery is a new space                             | accepted        |
| EC-02 | P1b-27 (seq rule)    | The server picks the winner among concurrent transitions by `seq`                                                                                                         | Dishonest pick shows as W16                                              | accepted        |
| EC-03 | P1b-30 #2            | A plain member names a bogus `keyringHead` and freezes every writer, the removing admin included                                                                          | Decided A: block clears once removed or revoked                          | ticketed P1b-30 |
| EC-04 | P1b-30 #1            | W20 block clears on the losing author's checkpoint before its redo; C writes to U                                                                                         | Decided B: clears only on an applied later transition                    | ticketed P1b-30 |
| EC-05 | P1b-30 analyst A     | After a member is removed, the rule-4 W5 caused by its bogus reference must also turn into a badge                                                                        | Folded into P1b-30 requirement 11                                        | ticketed P1b-30 |
| EC-06 | P1b-30 analyst A     | A re-added member whose old bogus records are still held re-freezes the space                                                                                             | Visible (W5b again); spec silent on clearing it                          | open            |
| EC-07 | P1b-30 analyst A     | Whether a member's later version of a record clears its earlier `keyringHead` reference                                                                                   | Spec silent                                                              | open            |
| EC-08 | P1b-30 analyst B     | A losing author that drops its change must write a plain rotation to clear W20: one extra epoch per race                                                                  | Accepted cost                                                            | accepted        |
| EC-09 | P1b-27 … 30 readings | A superseded record stays readable by every recipient the losing `epoch` record sealed to                                                                                 | Residual risk written in crypto-spec                                     | accepted        |
| EC-10 | P1b-30 fix (EC-1)    | The server refuses the losing author's redo: W20 blocks every writer holding records naming E, room admins included, so nobody can write the clearing rotation or removal | Visible freeze (W20 names B, W12 at B); exit only by revoking B's device | open            |
| EC-11 | P1b-30 fix (EC-2)    | A covered role change served as a row to C but "refused" to its author: C's state at e+1 differs from a stub holder's; a later `member_list` check fails on one side      | W10 on that side, possibly a W16 split                                   | open            |

## Crypto formats

| ID    | Source            | Scenario                                                                                         | Current behaviour                                          | Status          |
| ----- | ----------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- | --------------- |
| EC-20 | Human, 2026-12-18 | A future change to record encryption (AEAD, padding, signature input) needs a per-record version | Only `schema_version` (payload) and the `v2` signing label | ticketed P1b-31 |

## Browser demo (DEMO-01)

| ID    | Source  | Scenario                                                                                                                               | Current behaviour                                                                                                                                                          | Status   |
| ----- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| EC-30 | DEMO-01 | The HPKE key share is not authenticated to its sender; the reader trusts the server-named sender as the wallet's member                | Demo only; the protocol client takes members from signed keyring records                                                                                                   | accepted |
| EC-31 | DEMO-01 | A member re-shares to a third user: the other members do not learn of it and reject the new writer (`no_write_rights`)                 | Visible rejection; real fix is a signed membership record (P1b-27 … P1b-30)                                                                                                | accepted |
| EC-32 | DEMO-01 | A reader that never saw version n accepts version n − 1 served by the server; the rollback guard covers seen records only              | Demo skips the stub / `dev_seq` accounting of crypto-spec § Integrity; the demo UI must not present an unseen rollback as verified (Bob's panel warns while one is active) | accepted |
| EC-33 | DEMO-01 | Pins are trust-on-first-use from the server directory until the SAS is compared                                                        | Shown as `pinned`, upgraded to `verified` on a SAS match                                                                                                                   | accepted |
| EC-34 | DEMO-01 | The reader does not check `envelope.spaceId` against the wallet before AEAD; a cross-space row fails only at the AEAD / signature step | Demo only; the AAD still binds `space_id`, so no foreign row is accepted                                                                                                   | accepted |
| EC-35 | DEMO-01 | The writer puts its own plaintext into `held` without verifying its own envelope                                                       | Demo only; the product client must go through `records_enc` and verification (INVARIANT #9)                                                                                | accepted |
