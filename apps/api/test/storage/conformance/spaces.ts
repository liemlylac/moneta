import { beforeEach, describe, expect, it } from 'vitest';
import { serverName, spaceId, userId } from '../../../src/storage/keys.js';
import type { Outbox } from '../../../src/storage/ports/outbox.js';
import type {
  RecordCommit,
  RecordCommitItem,
  Records,
} from '../../../src/storage/ports/records.js';
import type { CommitStep, SpaceMember, Spaces } from '../../../src/storage/ports/spaces.js';

const uuid = (n: number) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const space = spaceId(uuid(1));
const parent = spaceId(uuid(2));
const create = { kind: 'ledger', parentSpaceId: parent } as const;
const bytes = (length: number, value = 0) => Buffer.alloc(length, value).toString('base64url');
const member = (
  name: string,
  role: SpaceMember['role'] = 'member',
  server = 'a.example.com',
): SpaceMember => ({
  userId: userId('u_' + name.repeat(25) + 'a'),
  serverName: serverName(server),
  role,
});
const alice = member('a', 'admin');
const bob = member('b');
const carol = member('c');

export function item(n: number): RecordCommitItem {
  return {
    envelope: {
      spaceId: space,
      recordId: uuid(100 + n),
      authorDeviceId: uuid(3),
      version: 1,
      devSeq: n,
      epoch: 0,
      format: 1,
      schemaVersion: 1,
      prevHash: bytes(32),
      nonce: bytes(24, n),
      ciphertext: bytes(272),
      signature: bytes(64),
    },
    deleted: false,
    store: 'normal',
  };
}

type Adapter = { records: Records; spaces: Spaces; outbox: Outbox };

export function spacesSuite(
  setup: (onStep: (step: CommitStep) => void) => Adapter | Promise<Adapter>,
): void {
  describe('spaces port and transition commit', () => {
    let adapter: Adapter;
    let failAt: CommitStep | undefined;
    beforeEach(async () => {
      failAt = undefined;
      adapter = await setup((step) => {
        if (step === failAt) throw new Error(step);
      });
    });

    const commit = (
      expectedRevision: number,
      items: RecordCommitItem[],
      transition?: RecordCommit['transition'],
    ) =>
      adapter.records.commit(space, {
        expectedRevision,
        items,
        ...(expectedRevision === 0 && { create }),
        ...(transition && { transition }),
      });
    const genesis = () => commit(0, [item(1)], { epoch: 0, members: [alice, bob] });
    const events = async () => {
      const entries = await adapter.outbox.claim({ kind: 'space', key: space }, 100, 60_000);
      for (const { id } of entries) await adapter.outbox.ack(id);
      expect(entries.every(({ kind }) => kind === 'space_member')).toBe(true);
      return entries.map(({ payload }) => payload);
    };
    const change = ({ userId, serverName }: SpaceMember, role: SpaceMember['role'] | null) => ({
      userId,
      serverName,
      role,
    });
    const snapshot = async () => ({
      space: await adapter.spaces.get(space),
      records: await adapter.records.readRange(space, 0, 100, 'asc'),
    });

    it('creates the space with its genesis transition and returns detached snapshots', async () => {
      failAt = 'before_outbox';
      await expect(genesis()).rejects.toThrow(failAt);
      expect(await snapshot()).toEqual({ space: undefined, records: [] });
      failAt = undefined;
      expect(await genesis()).toMatchObject({ status: 'committed' });
      const expected = { revision: 1, epoch: 0, ...create, members: [alice, bob] };
      ((await adapter.spaces.get(space))!.members as SpaceMember[]).pop();
      expect(await adapter.spaces.get(space)).toEqual(expected);
      expect(await events()).toEqual([change(alice, 'admin'), change(bob, 'member')]);
    });

    it('writes one outbox entry per added, removed or changed member', async () => {
      await genesis();
      await events();
      const remote = member('b', 'member', 'b.example.com');
      const members = [alice, { ...bob, role: 'admin' as const }, carol, remote];
      await commit(1, [item(2)], { epoch: 1, members });
      expect(await events()).toEqual([
        change(bob, 'admin'),
        change(carol, 'member'),
        change(remote, 'member'),
      ]);
      await commit(2, [item(3)], { epoch: 2, members: [alice, carol, remote] });
      expect(await events()).toEqual([change(bob, null)]);
      // Decided before the removal.
      expect(await commit(2, [item(9)])).toEqual({ status: 'stale', revision: 3 });
      expect(await adapter.spaces.get(space)).toMatchObject({ revision: 3, epoch: 2 });
      await commit(3, [item(4)]);
      expect(await events()).toEqual([]);
    });

    it.each(['in order', 'reversed', 'concurrent', 'concurrent reversed'])(
      'keeps one winner of two competing transitions: %s',
      async (order) => {
        await genesis();
        await events();
        const first = { items: [item(2)], members: [alice, carol] };
        const second = { items: [item(3)], members: [alice] };
        const [winner, loser] = order.includes('reversed') ? [second, first] : [first, second];
        const push = (revision: number, { items, members }: typeof first) =>
          commit(revision, items, { epoch: 1, members });
        const results = order.startsWith('concurrent')
          ? await Promise.all([push(1, winner), push(1, loser)])
          : [await push(1, winner), await push(1, loser)];
        expect(results[0]).toMatchObject({ status: 'committed' });
        expect(results[1]).toEqual({ status: 'stale', revision: 2 });
        await events();
        const before = await adapter.spaces.get(space);
        expect(await push(2, loser)).toMatchObject({
          status: 'committed',
          results: [{ outcome: 'row', seq: 3 }],
        });
        expect(await adapter.spaces.get(space)).toEqual(before);
        expect(before).toMatchObject({ revision: 2, epoch: 1, members: winner.members });
        expect(await events()).toEqual([]);
      },
    );

    it('writes nothing when a transition has a refused item', async () => {
      await genesis();
      await commit(1, [{ ...item(2), store: 'stub_only', reason: 'forbidden' }]);
      await events();
      const before = await snapshot();
      const refusedItems: RecordCommitItem[] = [
        { ...item(1), envelope: { ...item(1).envelope, nonce: bytes(24, 9) } },
        { ...item(4), store: 'stub_only', reason: 'forbidden' },
        item(2),
      ];
      for (const refused of refusedItems) {
        expect(await commit(1, [item(3), refused], { epoch: 1, members: [alice] })).toMatchObject({
          status: 'rejected',
          results: [{ outcome: 'refused', reason: 'conflict' }, {}],
        });
      }
      expect(await snapshot()).toEqual(before);
      expect(await events()).toEqual([]);
    });

    it('accepts only the current or next epoch, and none in a space without one', async () => {
      const transition = (epoch: number) => ({ epoch, members: [alice] });
      expect(await commit(0, [item(1)], transition(1))).toMatchObject({ status: 'rejected' });
      expect(await adapter.spaces.get(space)).toBeUndefined();
      await commit(0, [item(1)]);
      expect(await adapter.spaces.get(space)).toEqual({ revision: 1, ...create, members: [] });
      for (const epoch of [0, 1]) {
        const result = await commit(1, [item(2)], transition(epoch));
        expect(result).toMatchObject({ status: 'rejected' });
      }
      adapter = await setup(() => {});
      await genesis();
      const conflict = {
        status: 'rejected',
        results: [{ outcome: 'refused', reason: 'conflict' }],
      };
      expect(await commit(1, [item(2)], transition(0))).toMatchObject(conflict);
      expect(await commit(1, [item(2)], transition(2))).toMatchObject(conflict);
      await commit(1, [item(2)], transition(1));
      expect(await commit(2, [item(3)], transition(0))).toMatchObject(conflict);
      expect((await snapshot()).records).toHaveLength(2);
    });

    it('rejects a malformed transition without writing', async () => {
      await genesis();
      const before = await snapshot();
      const invalid = [
        { epoch: 1, members: [] },
        { epoch: 1, members: [alice, { ...alice, role: 'member' as const }] },
        { epoch: 1, members: [{ ...alice, userId: 'nobody' as SpaceMember['userId'] }] },
        { epoch: 1.5, members: [alice] },
      ];
      for (const transition of invalid) {
        await expect(commit(1, [item(2)], transition)).rejects.toThrow();
      }
      await expect(commit(1, [], { epoch: 1, members: [alice] })).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
    });

    it.each(['seq_allocated', 'items_stored', 'transition_applied', 'before_outbox'] as const)(
      'leaves no trace when a commit fails at %s',
      async (step) => {
        await genesis();
        await events();
        const before = await snapshot();
        const push = () => commit(1, [item(2), item(3)], { epoch: 1, members: [alice, carol] });
        failAt = step;
        // An ordinary batch with a demotion and a refusal must vanish as well.
        const update = item(4);
        const demoting = { ...update.envelope, recordId: uuid(101), version: 2 };
        await expect(
          commit(1, [
            { ...update, envelope: demoting },
            { ...item(5), store: 'stub_only', reason: 'forbidden' },
          ]),
        ).rejects.toThrow(step);
        await expect(push()).rejects.toThrow(step);
        expect(await snapshot()).toEqual(before);
        expect(await events()).toEqual([]);
        expect(
          await adapter.records.getStubs(space, [uuid(101), uuid(105), uuid(102), uuid(103)]),
        ).toEqual([]);
        failAt = undefined;
        expect(await push()).toMatchObject({
          status: 'committed',
          results: [{ seq: 2 }, { seq: 3 }],
        });
        expect(await events()).toHaveLength(2);
        expect(await commit(2, [item(5)])).toMatchObject({ results: [{ outcome: 'row', seq: 4 }] });
      },
    );

    it('answers exact retries of genesis and old transitions as the first time', async () => {
      const first = await genesis();
      const second = await commit(1, [item(2)], { epoch: 1, members: [alice] });
      await commit(2, [item(3)], { epoch: 2, members: [alice, carol] });
      await events();
      const before = await snapshot();
      expect(await genesis()).toEqual(first);
      expect(await commit(1, [item(2)], { epoch: 1, members: [alice] })).toEqual(second);
      expect(await commit(3, [item(2)], { epoch: 3, members: [bob] })).toEqual(second);
      expect(await snapshot()).toEqual(before);
      expect(await events()).toEqual([]);
      expect(await commit(1, [item(2), item(4)])).toEqual({ status: 'stale', revision: 3 });
    });
  });
}
