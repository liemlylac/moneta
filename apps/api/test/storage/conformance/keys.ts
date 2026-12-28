import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Keys, PairId } from '../../../src/storage/ports/keys.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { account, alice, bob, bytes, plain } from './users.js';

const material = (n: number) => ({ opaqueRecord: bytes(n, 192), pepper: bytes(n + 64) });
const stored = (pairId: PairId, n: number) => ({
  pairId,
  opaqueRecord: plain(bytes(n, 192)),
  pepper: plain(bytes(n + 64)),
});

export function keysSuite(factory: () => StorageHandle | Promise<StorageHandle>): void {
  describe('keys: escrow', () => {
    let handle: StorageHandle;
    let keys: Keys;
    beforeEach(async () => {
      handle = await factory();
      keys = handle.storage.keys;
    });
    afterEach(() => handle.close());

    const put = (n: number, keep?: PairId) => keys.putPendingEscrow(alice, material(n), keep);
    const read = async (user = alice) => {
      const { active, pending, attempts } = await keys.getEscrow(user);
      const flat = (pair: (typeof pending)[number]) => ({
        pairId: pair.pairId,
        opaqueRecord: plain(pair.opaqueRecord),
        pepper: plain(pair.pepper),
      });
      return { ...(active && { active: flat(active) }), pending: pending.map(flat), attempts };
    };
    const ids = async () => {
      const { active, pending } = await read();
      return { active: active?.pairId, pending: pending.map((pair) => pair.pairId) };
    };
    const attempts = async () => (await read()).attempts;
    const charge = async (max = 10) => {
      const result = await keys.chargeAttempt(alice, max);
      if (result.status !== 'charged') throw new Error('expected a charge');
      return result.chargeId;
    };
    const empty = { pending: [], attempts: 0 };

    it('has nothing for an unknown user and ignores calls that need state', async () => {
      await keys.deleteEscrow(alice);
      await keys.resetAttempts(alice);
      await keys.refundAttempt(alice, 'unknown');
      expect(await keys.chargeAttempt(alice, 1)).toStrictEqual({ status: 'no_pair' });
      await expect(keys.confirmPendingEscrow(alice, 'unknown')).rejects.toMatchObject({
        kind: 'conflict',
      });
      expect(await read()).toStrictEqual(empty);
    });

    it('stores a pending pair under a new UUID, as copies, apart from the login record', async () => {
      await handle.storage.users.create(account());
      const input = material(2);
      const id = await keys.putPendingEscrow(alice, input);
      input.opaqueRecord.fill(9);
      input.pepper.fill(9);
      const out = await keys.getEscrow(alice);
      out.pending[0]?.pepper.fill(8);
      out.pending[0]?.opaqueRecord.fill(8);
      expect(id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      expect(await read()).toStrictEqual({ pending: [stored(id, 2)], attempts: 0 });
      expect(await read(bob)).toStrictEqual(empty);
      const login = await handle.storage.users.get(alice);
      expect(plain(login?.opaqueRecord)).toEqual(plain(account().opaqueRecord));
      expect(login?.version).toBe(1);
      await keys.confirmPendingEscrow(alice, id);
      (await keys.getEscrow(alice)).active?.pepper.fill(8);
      expect(await read()).toStrictEqual({ active: stored(id, 2), pending: [], attempts: 0 });
    });

    it('adds a pair without touching the active one or the counter', async () => {
      const first = await put(1);
      await keys.confirmPendingEscrow(alice, first);
      const chargeId = await charge();
      const second = await put(2);
      expect(second).not.toBe(first);
      expect(await read()).toStrictEqual({
        active: stored(first, 1),
        pending: [stored(second, 2)],
        attempts: 1,
      });
      await keys.refundAttempt(alice, chargeId);
      expect(await attempts()).toBe(0);
    });

    it('drops the oldest pending pair that is not kept', async () => {
      const active = await put(0);
      await keys.confirmPendingEscrow(alice, active);
      const [a, b, c] = [await put(1), await put(2), await put(3)];
      const d = await put(4, a);
      expect(await ids()).toEqual({ active, pending: [a, c, d] });
      const e = await put(5, active);
      expect(await ids()).toEqual({ active, pending: [c, d, e] });
      const f = await put(6);
      expect(await ids()).toEqual({ active, pending: [d, e, f] });
      expect([a, b, c, d, e, f]).toHaveLength(new Set([a, b, c, d, e, f]).size);
    });

    it('never holds more than three pending pairs under parallel setups', async () => {
      const kept = await put(0);
      const added = await Promise.all([1, 2, 3, 4, 5].map((n) => put(n, kept)));
      const { pending } = await ids();
      expect(pending).toHaveLength(3);
      expect(pending[0]).toBe(kept);
      expect(new Set(pending).size).toBe(3);
      expect(added).toEqual(expect.arrayContaining(pending.slice(1)));
    });

    it('confirms a pair, deletes older ones, keeps later ones and resets', async () => {
      const [a, b, c] = [await put(1), await put(2), await put(3)];
      await keys.confirmPendingEscrow(alice, a);
      const chargeId = await charge();
      await keys.confirmPendingEscrow(alice, b);
      await keys.refundAttempt(alice, chargeId);
      expect(await read()).toStrictEqual({
        active: stored(b, 2),
        pending: [stored(c, 3)],
        attempts: 0,
      });
    });

    it('leaves everything as it was on a repeated or refused confirm', async () => {
      const gone = await put(1);
      const active = await put(2);
      await keys.confirmPendingEscrow(alice, active);
      await put(3);
      const chargeId = await charge();
      const before = await read();
      await keys.confirmPendingEscrow(alice, active);
      for (const id of [gone, 'unknown']) {
        await expect(keys.confirmPendingEscrow(alice, id)).rejects.toMatchObject({
          kind: 'conflict',
        });
      }
      expect(await read()).toStrictEqual(before);
      await keys.refundAttempt(alice, chargeId);
      expect(await attempts()).toBe(0);
    });

    it.each([
      ['older first', [0, 1]],
      ['newer first', [1, 0]],
    ])('ends on the newer pair after parallel confirms, %s', async (_, order) => {
      const pairs = [await put(1), await put(2)];
      const later = await put(3);
      await charge();
      const results = await Promise.allSettled(
        order.map((i) => keys.confirmPendingEscrow(alice, pairs[i] ?? '')),
      );
      expect(results[order.indexOf(1)]).toMatchObject({ status: 'fulfilled' });
      expect(await read()).toStrictEqual({
        active: stored(pairs[1] ?? '', 2),
        pending: [stored(later, 3)],
        attempts: 0,
      });
    });

    it('accepts the same confirm twice at once', async () => {
      const id = await put(1);
      await Promise.all([1, 2].map(() => keys.confirmPendingEscrow(alice, id)));
      expect(await ids()).toEqual({ active: id, pending: [] });
    });

    it.each([true, false])(
      'keeps a setup that races a confirm (confirm first: %s)',
      async (first) => {
        const id = await put(1);
        const confirm = () => keys.confirmPendingEscrow(alice, id);
        const [x, y] = await Promise.all(first ? [confirm(), put(2)] : [put(2), confirm()]);
        const newer = typeof x === 'string' ? x : y;
        expect(await ids()).toEqual({ active: id, pending: [newer] });
      },
    );

    it('removes every pair on turn-off but keeps the counter and its charges', async () => {
      await keys.confirmPendingEscrow(alice, await put(1));
      await put(2);
      const other = await keys.putPendingEscrow(bob, material(3));
      const chargeId = await charge();
      await keys.deleteEscrow(alice);
      expect(await keys.chargeAttempt(alice, 10)).toStrictEqual({ status: 'no_pair' });
      expect(await read()).toStrictEqual({ pending: [], attempts: 1 });
      expect(await read(bob)).toStrictEqual({ pending: [stored(other, 3)], attempts: 0 });
      await keys.refundAttempt(alice, chargeId);
      expect(await attempts()).toBe(0);
    });

    it('charges exactly max of many parallel starts, then deletes every pair', async () => {
      await keys.confirmPendingEscrow(alice, await put(1));
      await put(2);
      const results = await Promise.all(
        Array.from({ length: 10 }, () => keys.chargeAttempt(alice, 3)),
      );
      const chargeIds = results.flatMap((r) => (r.status === 'charged' ? [r.chargeId] : []));
      expect(new Set(chargeIds).size).toBe(3);
      // Only the first refusal finds pairs to delete.
      expect(results.filter((r) => r.status === 'locked')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'no_pair')).toHaveLength(6);
      // One attempt is left for the check of a new setup.
      expect(await read()).toStrictEqual({ pending: [], attempts: 2 });
      for (const id of chargeIds) await keys.refundAttempt(alice, id);
      expect(await attempts()).toBe(2);
    });

    it('keeps the pairs while the cap is only reached', async () => {
      const id = await put(1);
      await charge(1);
      expect(await read()).toStrictEqual({ pending: [stored(id, 1)], attempts: 1 });
      expect(await keys.chargeAttempt(alice, 1)).toStrictEqual({ status: 'locked' });
      expect(await read()).toStrictEqual(empty);
    });

    it('counts each user apart', async () => {
      await put(1);
      await keys.putPendingEscrow(bob, material(2));
      await charge(1);
      expect(await keys.chargeAttempt(bob, 1)).toMatchObject({ status: 'charged' });
      await keys.resetAttempts(bob);
      expect(await attempts()).toBe(1);
    });

    it('does not revive attempts when max is lowered', async () => {
      await put(1);
      for (let i = 0; i < 4; i += 1) await charge();
      expect(await attempts()).toBe(4);
      expect(await keys.chargeAttempt(alice, 2)).toStrictEqual({ status: 'locked' });
      expect(await read()).toStrictEqual({ pending: [], attempts: 1 });
    });

    it('refunds only the named charge, once', async () => {
      await put(1);
      const [first] = [await charge(), await charge(), await charge()];
      await Promise.all([1, 2].map(() => keys.refundAttempt(alice, first)));
      await keys.refundAttempt(alice, first);
      await keys.refundAttempt(alice, 'unknown');
      await keys.refundAttempt(bob, first);
      expect(await attempts()).toBe(2);
      expect((await read(bob)).attempts).toBe(0);
    });

    it('ignores a refund of a charge made before a reset', async () => {
      await put(1);
      const old = await charge();
      await keys.resetAttempts(alice);
      expect(await attempts()).toBe(0);
      await charge();
      await keys.refundAttempt(alice, old);
      expect(await attempts()).toBe(1);
    });

    it('lets a new setup be checked and confirmed after a lockout', async () => {
      await put(1);
      await charge(3);
      await charge(3);
      await charge(3);
      expect(await keys.chargeAttempt(alice, 3)).toStrictEqual({ status: 'locked' });
      const id = await put(2);
      const chargeId = await charge(3);
      expect(await attempts()).toBe(3);
      await keys.refundAttempt(alice, chargeId);
      await keys.confirmPendingEscrow(alice, id);
      expect(await read()).toStrictEqual({ active: stored(id, 2), pending: [], attempts: 0 });
    });

    it('locks again after one abandoned attempt that follows a lockout', async () => {
      await put(0);
      await charge(2);
      await charge(2);
      await keys.chargeAttempt(alice, 2);
      await put(1);
      await charge(2);
      expect(await keys.chargeAttempt(alice, 2)).toStrictEqual({ status: 'locked' });
      expect(await read()).toStrictEqual({ pending: [], attempts: 1 });
    });

    it.each([0, -1, 1.5, NaN, Infinity])('refuses max %s and changes nothing', async (max) => {
      const id = await put(1);
      await charge();
      await expect(keys.chargeAttempt(alice, max)).rejects.toBeInstanceOf(RangeError);
      expect(await read()).toStrictEqual({ pending: [stored(id, 1)], attempts: 1 });
    });
  });
}
