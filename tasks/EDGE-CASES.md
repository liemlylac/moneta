# Edge cases

Edge cases found while working a ticket and left out of its scope. One entry each (ID, the ticket
that found it, the case, today's behaviour); the planner turns them into later tickets.

- **EC-1 (P1b-30). W20 freeze when the server refuses the losing author's redo.** B's records name
  the losing `epoch` record E, which drops U; the server refuses B's redo. Every writer holding
  those records, room admins included, is blocked by W20, so no one can write the rotation, removal
  or demotion that would clear it, and B redoes only once per newly applied epoch. Today: a visible
  freeze (W20 names B, W12 at B); exit only by B's own UMK revoking that device.
- **EC-2 (P1b-30). Covered role change served as a row to C, "refused" to its author.** The author
  withdraws it (W22 at C). C's state at `e+1` includes the change, a stub holder's does not, so a
  later transition's `member_list` fails the equality check on one side. Today: W10 on that side,
  then a possible W16 split; not specified further.
