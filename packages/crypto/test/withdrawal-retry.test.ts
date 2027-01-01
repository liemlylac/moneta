import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../src/identity.js';
import { uekBindingCodec, type UserRef } from '../src/identity.js';
import * as W from '../src/keyring-writer.js';
import * as R from '../src/records.js';
import { stubsOnTop } from '../src/integrity.js';
import { redoAllowed } from '../src/write-rules.js';
import { replayKeyring, recordHashOf, type Held } from '../src/keyring-replay.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000c01';
const START: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
async function person(name: string, n: number, keys = generateUserKeys()) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = keys;
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const uekBindingSig = signObject(
    uekBindingCodec,
    { ...user, uekPub: uek.publicKey },
    umk.secretKey,
  );
  const recipient = {
    ...user,
    uekPub: uek.publicKey,
    uekBindingSig,
    umkPub: umk.publicKey,
    trust: 'pinned' as const,
  };
  const ctx = {
    cert,
    certSig: signObject(deviceCertCodec, cert, umk.secretKey),
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  return { user, uek, keys, ctx, recipient, w: { store, deviceId, user } };
}
const [alice, bob] = await Promise.all([person('alice', 1), person('bob', 2)]);
const freshAlice = await person('alice', 3, alice.keys);
const asView = (built: W.BuiltTransition, counters = built.counters): W.KeyringView => ({
  spaceId: SPACE,
  counters,
  seen: {},
  state: built.state,
  parent: R.chainLinkOf(built.records.at(-1) as R.RecordEnvelope),
  ek: built.ek,
  recipients: [alice.recipient, bob.recipient],
});
let seq = 0;
const rows = (built: W.Built, author: Awaited<ReturnType<typeof person>>) =>
  built.records.map((record): Held => ({ seq: ++seq, record, ctx: author.ctx }));
const stub = (entry: Held): Held => {
  if ('stub' in entry) throw Error('cannot stub a stub');
  return {
    seq: entry.seq,
    stub: R.chainLinkOf(entry.record),
    author: entry.ctx.author,
  };
};

describe('withdrawal retry', () => {
  it('replays v3 after a competing rotation for Alice, Bob and a fresh reader in either order', async () => {
    const genesis = await W.buildGenesis(
      alice.w,
      { spaceId: SPACE, counters: START, seen: {} },
      alice.recipient,
    );
    const first = await W.buildTransition(alice.w, asView(genesis), {
      adds: [{ ...bob.user, role: 'admin', history: 'all' }],
    });
    const raced = await W.buildTransition(alice.w, asView(first), { removes: [bob.user] });
    const target = raced.records[0] as R.RecordEnvelope;
    const rotation = await W.buildTransition(bob.w, { ...asView(first), counters: START }, {});
    const v2 = await W.buildWithdrawal(
      alice.w,
      { ...asView(first), counters: raced.counters },
      target,
    );
    const v3 = await W.buildWithdrawal(
      alice.w,
      { ...asView(rotation), counters: v2.counters },
      v2.records[0] as R.RecordEnvelope,
      {
        ctx: { ...alice.ctx, canWrite: () => true },
        priorEk: first.ek,
        receipt: { outcome: 'refused_stub', seq: 20 },
      },
    );
    expect(v3.records[0]).toMatchObject({ recordId: target.recordId, version: 3 });

    const base = [...rows(genesis, alice), ...rows(first, alice), ...rows(rotation, bob)];
    const refused = rows(raced, alice).map(stub);
    const withdrawalStub = stub(rows(v2, alice)[0] as Extract<Held, { record: R.RecordEnvelope }>);
    const withdrawalRow = rows(v3, alice)[0];
    if (!withdrawalRow || 'stub' in withdrawalRow) throw Error('missing v3 row');
    const all = [...base, ...refused, withdrawalStub, withdrawalRow];
    const replay = (entries: Held[], reader: Awaited<ReturnType<typeof person>>) =>
      replayKeyring({
        spaceId: SPACE,
        entries,
        self: reader.user,
        ownDevices: new Set([reader.w.deviceId]),
        uekSecret: reader.uek.secretKey,
        isRevokedAbove: () => false,
        fullResync: true,
        knownKeys: new Map([
          [0, { ek: genesis.ek, hk: genesis.hk }],
          [1, { ek: first.ek, hk: first.hk }],
          [2, { ek: rotation.ek, hk: rotation.hk }],
        ]),
      });
    const v3Hash = recordHashOf(R.chainLinkOf(withdrawalRow.record));
    const orders = [all, [...all].reverse()].map((ordered) =>
      ordered.map((entry, index) => ({ ...entry, seq: index + 1 })),
    );
    for (const order of orders) {
      for (const reader of [alice, bob, freshAlice]) {
        const result = replay(order, reader);
        expect(result.verdicts.get(v3Hash)).toEqual({ state: 'applied', reason: 'withdrawal' });
        expect(result.chain.at(-1)?.state).toEqual(rotation.state);
        expect(result.warnings.some((warning) => warning.code === 'W5')).toBe(false);
      }
    }
    const v2Record = v2.records[0] as R.RecordEnvelope;
    const v2Link = R.chainLinkOf(v2Record);
    const content = await R.encryptRecord(
      {
        spaceId: SPACE,
        recordId: target.recordId,
        authorDeviceId: alice.w.deviceId,
        epoch: rotation.state.epoch,
        version: 3,
        schemaVersion: target.schemaVersion,
        devSeq: v2Record.devSeq + 1,
        prevHash: R.recordHash(v2Link, v2Link.nonce, v2Link.ciphertextHash),
      },
      {
        payload: { kind: 'content' },
        deleted: false,
        seen: {},
        keyringHead: R.keyringHeadOf(R.chainLinkOf(rotation.records.at(-1) as R.RecordEnvelope)),
      },
      rotation.ek,
      alice.w.store,
    );
    const contentHeld: Held = { seq: 100, record: content, ctx: alice.ctx };
    const shared = [...base, ...rows(raced, alice), ...rows(v2, alice)];
    const cases = [
      {
        entries: [...shared, contentHeld],
        link: R.chainLinkOf(content),
        state: 'invalid' as const,
        reason: 'W10',
      },
      {
        entries: [...shared, ...rows(v3, alice)],
        link: R.chainLinkOf(v3.records[0] as R.RecordEnvelope),
        state: 'skipped' as const,
        reason: 'W22',
      },
    ];
    for (const testCase of cases) {
      const baseline = replay(testCase.entries.slice(0, -1), alice);
      const orders = [testCase.entries, [...testCase.entries].reverse()].map((ordered) =>
        ordered.map((entry, index) => ({ ...entry, seq: index + 1 })),
      );
      for (const order of orders) {
        const result = replay(order, alice);
        expect(result.verdicts.get(recordHashOf(R.chainLinkOf(v2Record)))).toEqual({
          state: 'skipped',
          reason: 'W22',
        });
        expect(result.verdicts.get(recordHashOf(testCase.link))).toEqual({
          state: testCase.state,
          reason: testCase.reason,
        });
        expect(result.chain).toEqual(baseline.chain);
      }
    }
  });

  it('requires refused deletion provenance for every later withdrawal version', async () => {
    const genesis = await W.buildGenesis(
      alice.w,
      { spaceId: SPACE, counters: START, seen: {} },
      alice.recipient,
    );
    const first = await W.buildTransition(alice.w, asView(genesis), {
      adds: [{ ...bob.user, role: 'admin', history: 'all' }],
    });
    const target = first.records[0] as R.RecordEnvelope;
    const withdrawal = await W.buildWithdrawal(alice.w, asView(first), target);
    const rotation = await W.buildTransition(alice.w, asView(first, withdrawal.counters), {});
    const prior = withdrawal.records[0] as R.RecordEnvelope;
    const retryView = { ...asView(rotation), counters: withdrawal.counters };
    const retry = {
      ctx: { ...alice.ctx, canWrite: () => true },
      priorEk: first.ek,
      receipt: { outcome: 'refused_stub' as const, seq: 3 },
    };
    await expect(
      W.buildWithdrawal(alice.w, asView(first, withdrawal.counters), prior, retry),
    ).rejects.toMatchObject({ code: 'not_withdrawable' });
    await expect(W.buildWithdrawal(alice.w, retryView, prior)).rejects.toMatchObject({
      code: 'not_withdrawable',
    });
    const content = await R.encryptRecord(
      {
        ...R.chainLinkOf(prior),
        version: 3,
        devSeq: withdrawal.counters.devSeq + 1,
        prevHash: withdrawal.counters.prevHash,
      },
      { payload: { kind: 'content' }, deleted: false, seen: {}, keyringHead: null },
      first.ek,
      alice.w.store,
    );
    await expect(W.buildWithdrawal(alice.w, retryView, content, retry)).rejects.toMatchObject({
      code: 'not_withdrawable',
    });
  });

  it('keeps an unopened higher version on top of a refused withdrawal stub', async () => {
    const genesis = await W.buildGenesis(
      alice.w,
      { spaceId: SPACE, counters: START, seen: {} },
      alice.recipient,
    );
    const first = await W.buildTransition(alice.w, asView(genesis), {
      adds: [{ ...bob.user, role: 'admin', history: 'all' }],
    });
    const target = first.records[0] as R.RecordEnvelope;
    const v2 = await W.buildWithdrawal(alice.w, asView(first), target);
    const row = v2.records[0] as R.RecordEnvelope;
    const v3Link = { ...R.chainLinkOf(row), version: 3, devSeq: row.devSeq + 1 };
    const entries = [
      {
        link: { ...R.chainLinkOf(target), authorDeviceId: bob.w.deviceId, devSeq: 9 },
        stub: true,
      },
      { link: R.chainLinkOf(target), stub: true },
      { link: R.chainLinkOf(row), stub: true },
      { link: v3Link, stub: false },
    ];
    expect(stubsOnTop(entries)).toEqual([
      {
        recordId: target.recordId,
        version: 3,
        authorDeviceId: alice.w.deviceId,
        devSeq: R.chainLinkOf(target).devSeq,
      },
    ]);
    expect(
      stubsOnTop(
        entries.map((entry, index) =>
          index === 3 ? { ...entry, inner: { seen: {}, keyringHead: null } } : entry,
        ),
      ),
    ).toEqual([]);
  });

  it('requires a strictly newer applied epoch after a refused withdrawal', () => {
    expect(redoAllowed({ appliedEpoch: 2, afterEpoch: 2, redoneAt: [] })).toBe(false);
    expect(redoAllowed({ appliedEpoch: 3, afterEpoch: 2, redoneAt: [] })).toBe(true);
  });
});
