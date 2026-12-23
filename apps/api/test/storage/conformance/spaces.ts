import { Envelope } from '@moneta/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { serverName, spaceId, userId } from '../../../src/storage/keys.js';
import type { Outbox } from '../../../src/storage/ports/outbox.js';
import type { RecordCommitItem, Records } from '../../../src/storage/ports/records.js';
import type {
  CommitStep,
  SpaceMember,
  Spaces,
  SpaceTransition,
} from '../../../src/storage/ports/spaces.js';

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

export function item(n: number, epoch = 0): RecordCommitItem {
  return {
    envelope: {
      spaceId: space,
      recordId: uuid(100 + n),
      authorDeviceId: uuid(3),
      version: 1,
      devSeq: n,
      epoch,
      format: 1,
      schemaVersion: 1,
      prevHash: bytes(32),
      nonce: bytes(24, n),
      ciphertext: bytes(272, n),
      signature: bytes(64),
    },
    deleted: false,
    store: 'normal',
  };
}

function version2(original: RecordCommitItem, n: number, epoch = 0): RecordCommitItem {
  const update = item(n, epoch);
  update.envelope.recordId = original.envelope.recordId;
  update.envelope.version = 2;
  return update;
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
      transition?: SpaceTransition,
    ) =>
      adapter.records.commit(space, {
        expectedRevision,
        items,
        ...(expectedRevision === 0 && { create }),
        ...(transition && { transition }),
      });
    const genesisItems = [item(1), item(2)];
    const genesis = () => commit(0, genesisItems, transition(0, [alice, bob]));
    const transition = (epoch: number, members = [alice]) => ({ epoch, members });
    const partition = { kind: 'space', key: space } as const;
    const events = async () => {
      const entries = await adapter.outbox.claim(partition, 100, 60_000);
      for (const { id } of entries) await adapter.outbox.ack(id);
      expect(entries.every(({ kind }) => kind === 'space_member')).toBe(true);
      return entries.map(({ payload }) => payload);
    };
    const change = ({ userId, serverName }: SpaceMember, role: SpaceMember['role'] | null) => ({
      userId,
      serverName,
      role,
    });
    const read = () => adapter.records.readRange(space, 0, 100, 'asc');
    const snapshot = async () => ({
      space: await adapter.spaces.get(space),
      records: await read(),
    });
    const row = ({ envelope }: RecordCommitItem, seq: number) => ({
      recordId: envelope.recordId,
      outcome: 'row',
      seq,
    });
    const expectRows = (records: unknown[], items: RecordCommitItem[], start = 1) => {
      const rows = records.map((record) => Envelope.parse(record));
      const expected = items.map(({ envelope }, i) => ({
        ...envelope,
        seq: start + i,
        deletedAt: null,
      }));
      expect(rows).toMatchObject(expected);
    };
    const expectNext = async (revision: number, entry: RecordCommitItem, seq: number) => {
      const results = [row(entry, seq)];
      expect(await commit(revision, [entry])).toEqual({ status: 'committed', results });
      expectRows(await adapter.records.readRange(space, seq - 1, 100, 'asc'), [entry], seq);
    };

    it('writes one outbox entry per changed member and refuses a stale ordinary push', async () => {
      await genesis();
      const created = (await adapter.spaces.get(space))!;
      expect(created).toEqual({ ...create, revision: 1, epoch: 0, members: [alice, bob] });
      (created.members as SpaceMember[]).pop();
      expect((await adapter.spaces.get(space))?.members).toEqual([alice, bob]);
      expect(await events()).toEqual([change(alice, 'admin'), change(bob, 'member')]);
      const remote = member('b', 'member', 'b.example.com');
      const members = [alice, { ...bob, role: 'admin' as const }, carol, remote];
      await commit(1, [item(3, 1)], transition(1, members));
      const added = [change(carol, 'member'), change(remote, 'member')];
      expect(await events()).toEqual([change(bob, 'admin'), ...added]);
      await commit(2, [item(4, 2)], transition(2, [alice, carol, remote]));
      expect(await events()).toEqual([change(bob, null)]);
      const before = await snapshot();
      expectRows(before.records, [...genesisItems, item(3, 1), item(4, 2)]);
      expect(before.space).toMatchObject({ revision: 3, epoch: 2 });
      expect(await commit(2, [item(5, 2)])).toEqual({ status: 'stale', revision: 3 });
      expect(await snapshot()).toEqual(before);
      await expectNext(3, item(5, 2), 5);
      expect(await events()).toEqual([]);
    });

    it.each(['in order', 'reversed', 'concurrent', 'concurrent reversed'])(
      'keeps one winner of two competing transitions: %s',
      async (order) => {
        await genesis();
        await events();
        const first = { items: [item(3, 1), item(4, 1)], members: [alice, carol] };
        const second = { items: [item(5, 1), item(6, 1)], members: [alice] };
        const [a, b] = order.includes('reversed') ? [second, first] : [first, second];
        const push = (revision: number, { items, members }: typeof first) =>
          commit(revision, items, transition(1, members));
        const concurrent = order.startsWith('concurrent');
        const resultA = concurrent ? push(1, a) : await push(1, a);
        const beforeStale = concurrent ? undefined : await snapshot();
        const [left, right] = await Promise.all([resultA, push(1, b)]);
        const firstWon = left.status === 'committed';
        const [winner, loser] = firstWon ? [a, b] : [b, a];
        const stale = firstWon ? right : left;
        expect(firstWon ? left.status : right.status).toBe('committed');
        expect(stale).toEqual({ status: 'stale', revision: 2 });
        const before = await snapshot();
        if (beforeStale) expect(before).toEqual(beforeStale);
        expectRows(before.records, [...genesisItems, ...winner.items]);
        expect(before.space).toMatchObject({ revision: 2, epoch: 1, members: winner.members });
        await events();
        expect((await push(2, loser)).status).toBe('committed');
        expect(await adapter.spaces.get(space)).toEqual(before.space);
        expectRows(await read(), [...genesisItems, ...winner.items, ...loser.items]);
        await expectNext(2, item(7, 1), 7);
        expect(await events()).toEqual([]);
      },
    );

    it('rolls back a refused transition and allows withdrawal of refused stubs', async () => {
      await genesis();
      await events();
      const refused = { ...item(3, 1), store: 'stub_only', reason: 'forbidden' } as const;
      const initial = await snapshot();
      const push = () => commit(1, [item(4, 1), refused], transition(1));
      expect((await push()).status).toBe('rejected');
      expect(await snapshot()).toEqual(initial);
      const stub = await commit(1, [refused]);
      const outcome = { ...row(refused, 3), outcome: 'refused_stub', reason: 'forbidden' };
      expect(stub).toEqual({ status: 'committed', results: [outcome] });
      const before = await snapshot();
      expect((await push()).status).toBe('rejected');
      expect(await snapshot()).toEqual(before);
      const withdrawal = { ...version2(refused, 4), deleted: true };
      expect(await commit(1, [withdrawal])).toMatchObject({ results: [row(withdrawal, 4)] });
      const tombstone = Envelope.parse((await read())[3]);
      expect(tombstone).toMatchObject(withdrawal.envelope);
      expect(tombstone.deletedAt).not.toBeNull();
      expect(await commit(1, [refused])).toEqual(stub);
      expect(await events()).toEqual([]);
    });

    it('refuses version 2 of each accepted transition item and keeps the original retry', async () => {
      await genesis();
      const items = [item(3, 1), item(4, 1)];
      const push = () => commit(1, items, transition(1));
      const accepted = await push();
      const before = await snapshot();
      const updates = items.map((entry, i) => version2(entry, i + 5, 1));
      expect(await commit(2, updates)).toMatchObject({
        results: [{ outcome: 'refused' }, { outcome: 'refused' }],
      });
      expect(await snapshot()).toEqual(before);
      expect(await push()).toEqual(accepted);
      expectRows(await read(), [...genesisItems, ...items]);
      await expectNext(2, item(5, 1), 5);
    });

    it('refuses invalid epochs and preserves the next seq', async () => {
      const empty = await snapshot();
      expect(await commit(0, [item(1, 1)], transition(1))).toMatchObject({ status: 'rejected' });
      expect(await snapshot()).toEqual(empty);
      await genesis();
      const before = await snapshot();
      for (const epoch of [0, 2]) {
        expect((await commit(1, [item(3, epoch)], transition(epoch))).status).toBe('rejected');
        expect(await snapshot()).toEqual(before);
      }
      await expectNext(1, item(3), 3);
    });

    it('throws for malformed transitions and mismatched item epochs without writing', async () => {
      await genesis();
      const before = await snapshot();
      for (const invalid of [transition(1, []), transition(1, [alice, alice]), transition(1.5)]) {
        await expect(commit(1, [item(3, 1)], invalid)).rejects.toThrow();
      }
      await expect(commit(1, [], transition(1))).rejects.toThrow();
      await expect(commit(1, [item(3, 1), item(4)], transition(1))).rejects.toThrow();
      expect(await snapshot()).toEqual(before);
      await expectNext(1, item(3), 3);
    });

    it.each(['seq_allocated', 'items_stored', 'transition_applied', 'before_outbox'] as const)(
      'leaves no trace when a commit fails at %s',
      async (step) => {
        failAt = step;
        await expect(genesis()).rejects.toThrow(step);
        expect(await snapshot()).toEqual({ space: undefined, records: [] });
        expect(await events()).toEqual([]);
        failAt = undefined;
        await genesis();
        expectRows(await read(), genesisItems);
        await events();
        const ordinary = item(3);
        await expectNext(1, ordinary, 3);
        const before = await snapshot();
        const update = version2(ordinary, 6);
        const items = [item(4, 1), item(5, 1)];
        const push = () => commit(1, items, transition(1, [alice, carol]));
        failAt = step;
        await expect(
          commit(1, [update, { ...item(7), store: 'stub_only', reason: 'forbidden' }]),
        ).rejects.toThrow(step);
        await expect(push()).rejects.toThrow(step);
        expect(await snapshot()).toEqual(before);
        expect(await events()).toEqual([]);
        const ids = [ordinary, item(7)].map(({ envelope }) => envelope.recordId);
        expect(await adapter.records.getStubs(space, ids)).toEqual([]);
        failAt = undefined;
        await push();
        expectRows(await read(), [...genesisItems, ordinary, ...items]);
        expect(await events()).toEqual([change(carol, 'member'), change(bob, null)]);
        await expectNext(2, item(7, 1), 6);
      },
    );

    it('answers exact batch retries before revision and epoch checks, but checks partial matches', async () => {
      const first = await genesis();
      const items = [item(3, 1), item(4, 1)];
      const second = await commit(1, items, transition(1));
      await commit(2, [item(5, 2)], transition(2));
      await events();
      const before = await snapshot();
      expect(await genesis()).toEqual(first);
      expect(await commit(1, items, transition(1))).toEqual(second);
      expect(await commit(3, items, transition(3, [bob]))).toEqual(second);
      const changed = { ...items[1]!, envelope: { ...items[1]!.envelope, nonce: bytes(24, 20) } };
      for (const partial of [
        [items[0]!, changed],
        [items[0]!, item(6, 1)],
      ]) {
        for (const order of [partial, [...partial].reverse()]) {
          expect(await commit(1, order, transition(1))).toEqual({ status: 'stale', revision: 3 });
          expect(await snapshot()).toEqual(before);
          expect(await commit(3, order, transition(1))).toMatchObject({ status: 'rejected' });
          expect(await snapshot()).toEqual(before);
        }
      }
      const fresh = item(6, 2);
      const results = [row(item(5, 2), 5), row(fresh, 6)];
      expect(await commit(3, [item(5, 2), fresh])).toEqual({ status: 'committed', results });
      expectRows(await read(), [...genesisItems, ...items, item(5, 2), fresh]);
      expect(await events()).toEqual([]);
    });
  });
}
