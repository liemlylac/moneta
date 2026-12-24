import { MAX_PENDING_ESCROW_PAIRS } from '@moneta/protocol';
import { uuidv7 } from '@moneta/schema';
import { ConflictError } from '../errors.js';
import type { UserId } from '../keys.js';
import type { ChargeId, Escrow, EscrowPair, Keys } from '../ports/keys.js';

type Row = Omit<Escrow, 'attempts'> & { attempts: number; charges: Set<ChargeId> };

const emptyRow = (): Row => ({ pending: [], attempts: 0, charges: new Set() });

function removePairs(row: Row): void {
  delete row.active;
  row.pending = [];
}

function setAttempts(row: Row, attempts: number): void {
  row.attempts = attempts;
  row.charges.clear();
}

// No operation awaits between its read and its write, so each one is atomic.
export function createMemoryKeys(): Keys {
  const rows = new Map<UserId, Row>();
  function rowOf(userId: UserId): Row {
    const row = rows.get(userId) ?? emptyRow();
    rows.set(userId, row);
    return row;
  }
  return {
    async putPendingEscrow(userId, { opaqueRecord, pepper }, keepPairId) {
      const pair: EscrowPair = {
        pairId: uuidv7(),
        opaqueRecord: new Uint8Array(opaqueRecord),
        pepper: new Uint8Array(pepper),
      };
      const row = rowOf(userId);
      row.pending.push(pair);
      if (row.pending.length > MAX_PENDING_ESCROW_PAIRS) {
        const oldest = row.pending.findIndex(({ pairId }) => pairId !== keepPairId);
        row.pending.splice(oldest, 1);
      }
      return pair.pairId;
    },
    async confirmPendingEscrow(userId, pairId) {
      const row = rows.get(userId);
      if (row?.active?.pairId === pairId) return;
      const index = row?.pending.findIndex((pair) => pair.pairId === pairId) ?? -1;
      const pair = row?.pending[index];
      if (!row || !pair) throw new ConflictError();
      row.active = pair;
      row.pending = row.pending.slice(index + 1);
      setAttempts(row, 0);
    },
    async getEscrow(userId) {
      const { active, pending, attempts } = rows.get(userId) ?? emptyRow();
      return structuredClone({ ...(active && { active }), pending, attempts });
    },
    async deleteEscrow(userId) {
      const row = rows.get(userId);
      if (row) removePairs(row);
    },
    async chargeAttempt(userId, max) {
      if (!Number.isSafeInteger(max) || max < 1) throw new RangeError('max must be positive');
      const row = rows.get(userId);
      if (!row) return { status: 'no_pair' };
      if (row.attempts >= max) {
        removePairs(row);
        setAttempts(row, max - 1);
        return { status: 'locked' };
      }
      if (!row.active && row.pending.length === 0) return { status: 'no_pair' };
      const chargeId = uuidv7();
      row.attempts += 1;
      row.charges.add(chargeId);
      return { status: 'charged', chargeId };
    },
    async refundAttempt(userId, chargeId) {
      const row = rows.get(userId);
      if (row?.charges.delete(chargeId)) row.attempts -= 1;
    },
    async resetAttempts(userId) {
      const row = rows.get(userId);
      if (row) setAttempts(row, 0);
    },
  };
}
