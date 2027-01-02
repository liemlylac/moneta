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
    const alien = await R.encryptRecord(
      {
        spaceId: SPACE,
        recordId: target.recordId,
        authorDeviceId: bob.w.deviceId,
        epoch: rotation.state.epoch,
        version: 3,
        schemaVersion: target.schemaVersion,
        devSeq: rotation.counters.devSeq + 1,
        prevHash: rotation.counters.prevHash,
      },
      {
        payload: null,
        deleted: true,
        seen: {},
        keyringHead: R.keyringHeadOf(R.chainLinkOf(rotation.records.at(-1) as R.RecordEnvelope)),
      },
      rotation.ek,
      bob.w.store,
    );
    const alienResult = replay(
      [...base, ...refused, { seq: 200, record: alien, ctx: bob.ctx }],
      alice,
    );
    expect(alienResult.verdicts.get(recordHashOf(R.chainLinkOf(alien)))).not.toEqual({
      state: 'applied',
      reason: 'withdrawal',
    });

    const hkDeletion = await R.encryptRecord(
      {
        spaceId: SPACE,
        recordId: target.recordId,
        authorDeviceId: alice.w.deviceId,
        epoch: rotation.state.epoch,
        version: 4,
        schemaVersion: target.schemaVersion,
        devSeq: v3.counters.devSeq + 1,
        prevHash: v3.counters.prevHash,
      },
      {
        payload: null,
        deleted: true,
        seen: {},
        keyringHead: R.keyringHeadOf(R.chainLinkOf(rotation.records.at(-1) as R.RecordEnvelope)),
      },
      rotation.hk,
      alice.w.store,
    );
    const hkResult = replay(
      [
        ...base,
        ...refused,
        withdrawalStub,
        withdrawalRow,
        { seq: 201, record: hkDeletion, ctx: alice.ctx },
      ],
      alice,
    );
    expect(hkResult.verdicts.get(recordHashOf(R.chainLinkOf(hkDeletion)))).not.toEqual({
      state: 'applied',
      reason: 'withdrawal',
    });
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
        expect(result.warnings).toContainEqual({
          code: testCase.reason,
          deviceIds: [alice.w.deviceId],
          recordIds: [target.recordId],
        });
      }
    }
  }, 15000);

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
    for (const seq of [0, -1, 1.5]) {
      await expect(
        W.buildWithdrawal(alice.w, retryView, prior, {
          ...retry,
          receipt: { outcome: 'refused_stub', seq },
        }),
      ).rejects.toMatchObject({ code: 'not_withdrawable' });
    }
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
    await expect(
      W.buildWithdrawal(alice.w, retryView, prior, {
        ...retry,
        receipt: { outcome: 'refused_stub', seq: 0 },
      }),
    ).rejects.toMatchObject({ code: 'not_withdrawable' });
    await expect(
      W.buildWithdrawal(alice.w, retryView, prior, {
        ...retry,
        receipt: { outcome: 'row' as 'refused_stub', seq: 3 },
      }),
    ).rejects.toMatchObject({ code: 'not_withdrawable' });
  });

  it('does not let another device withdraw a refused version one keyring row', async () => {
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
    const alien = await R.encryptRecord(
      {
        spaceId: SPACE,
        recordId: target.recordId,
        authorDeviceId: bob.w.deviceId,
        epoch: first.state.epoch,
        version: 2,
        schemaVersion: target.schemaVersion,
        devSeq: 1,
        prevHash: R.GENESIS_PREV_HASH,
      },
      {
        payload: null,
        deleted: true,
        seen: {},
        keyringHead: R.keyringHeadOf(R.chainLinkOf(first.records.at(-1) as R.RecordEnvelope)),
      },
      first.ek,
      bob.w.store,
    );
    const result = replayKeyring({
      spaceId: SPACE,
      entries: [
        ...rows(genesis, alice),
        ...rows(first, alice),
        ...raced.records.map((record, index): Held =>
          index === 0
            ? { seq: 20, stub: R.stubOf(record), author: alice.user }
            : { seq: 21, record, ctx: alice.ctx },
        ),
        { seq: 100, record: alien, ctx: bob.ctx },
      ],
      self: alice.user,
      ownDevices: new Set([alice.w.deviceId]),
      uekSecret: alice.uek.secretKey,
      isRevokedAbove: () => false,
      fullResync: true,
      knownKeys: new Map([
        [0, { ek: genesis.ek, hk: genesis.hk }],
        [1, { ek: first.ek, hk: first.hk }],
      ]),
    });
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'W5' }));
    expect(result.verdicts.get(recordHashOf(R.chainLinkOf(alien)))).not.toEqual({
      state: 'applied',
      reason: 'withdrawal',
    });
  });

  it('requires the withdrawal chain to reach version 1 above the purge floor', async () => {
    const genesis = await W.buildGenesis(
      alice.w,
      { spaceId: SPACE, counters: START, seen: {} },
      alice.recipient,
    );
    const first = await W.buildTransition(alice.w, asView(genesis), {
      adds: [{ ...bob.user, role: 'admin', history: 'all' }],
    });
    const raced = await W.buildTransition(alice.w, asView(first), {});
    const target = raced.records[0] as R.RecordEnvelope;
    const v2 = await W.buildWithdrawal(alice.w, asView(first, raced.counters), target);
    const rotation = await W.buildTransition(bob.w, asView(first, START), {});
    const v3 = await W.buildWithdrawal(
      alice.w,
      asView(rotation, v2.counters),
      v2.records[0] as R.RecordEnvelope,
      {
        ctx: { ...alice.ctx, canWrite: () => true },
        priorEk: first.ek,
        receipt: { outcome: 'refused_stub', seq: 20 },
      },
    );
    const v2Copy = rows(v2, alice)[0];
    if (!v2Copy || 'stub' in v2Copy) throw Error('missing v2');
    const displaced = {
      ...R.chainLinkOf(v2Copy.record),
      recordId: '01890a5d-ac96-774b-bcce-b30200000c99',
    };
    const held = [
      ...rows(genesis, alice),
      ...rows(first, alice),
      ...rows(raced, alice).map(stub),
      { seq: v2Copy.seq, stub: displaced, author: alice.user },
      ...rows(rotation, bob),
      ...rows(v3, alice),
    ];
    const withdrawal = v3.records[0] as R.RecordEnvelope;
    const result = replayKeyring({
      spaceId: SPACE,
      entries: held,
      self: alice.user,
      ownDevices: new Set([alice.w.deviceId]),
      uekSecret: alice.uek.secretKey,
      isRevokedAbove: () => false,
      fullResync: true,
      floors: { [alice.w.deviceId]: Math.max(1, withdrawal.devSeq - 1) },
      knownKeys: new Map([
        [0, { ek: genesis.ek, hk: genesis.hk }],
        [1, { ek: first.ek, hk: first.hk }],
        [2, { ek: rotation.ek, hk: rotation.hk }],
      ]),
    });
    expect(result.verdicts.get(recordHashOf(R.chainLinkOf(withdrawal)))).not.toEqual({
      state: 'applied',
      reason: 'withdrawal',
    });
    const floored = replayKeyring({
      spaceId: SPACE,
      entries: held,
      self: alice.user,
      ownDevices: new Set([alice.w.deviceId]),
      uekSecret: alice.uek.secretKey,
      isRevokedAbove: () => false,
      fullResync: true,
      floors: { [alice.w.deviceId]: withdrawal.devSeq },
      knownKeys: new Map([
        [0, { ek: genesis.ek, hk: genesis.hk }],
        [1, { ek: first.ek, hk: first.hk }],
        [2, { ek: rotation.ek, hk: rotation.hk }],
      ]),
    });
    expect(floored.verdicts.get(recordHashOf(R.chainLinkOf(withdrawal)))).toEqual({
      state: 'applied',
      reason: 'withdrawal',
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

  it.each([
    'same device',
    'missing predecessor',
    'purged predecessor',
    'HK deletion',
    'revoked',
  ] as const)(
    'only retires an incomplete transition with an authorized withdrawal: %s',
    async (scenario) => {
      const genesis = await W.buildGenesis(
        alice.w,
        { spaceId: SPACE, counters: START, seen: {} },
        alice.recipient,
      );
      const first = await W.buildTransition(alice.w, asView(genesis), {
        adds: [{ ...bob.user, role: 'admin', history: 'all' }],
      });
      const candidate = await W.buildTransition(alice.w, asView(first), { removes: [bob.user] });
      const [target, epochRow] = rows(candidate, alice);
      if (!target || !epochRow || 'stub' in target || 'stub' in epochRow) throw Error();
      const wrongDevice = scenario === 'same device';
      const author = wrongDevice ? bob : alice;
      const counters = wrongDevice ? START : candidate.counters;
      const link = R.chainLinkOf(target.record);
      const write = async (version: number, prior: W.Counters, key: Uint8Array) =>
        R.encryptRecord(
          {
            ...link,
            version,
            authorDeviceId: author.w.deviceId,
            epoch: first.state.epoch,
            devSeq: prior.devSeq + 1,
            prevHash: prior.prevHash,
          },
          {
            payload: null,
            deleted: true,
            seen: {},
            keyringHead: R.keyringHeadOf(R.chainLinkOf(first.records.at(-1)!)),
          },
          key,
          author.w.store,
        );
      const asStub = (record: R.RecordEnvelope): Held => ({
        seq: ++seq,
        stub: R.chainLinkOf(record),
        author: author.user,
      });
      const next = (record: R.RecordEnvelope): W.Counters => ({
        devSeq: record.devSeq,
        prevHash: R.recordHash(
          R.chainLinkOf(record),
          record.nonce,
          R.chainLinkOf(record).ciphertextHash,
        ),
      });
      const copies: Held[] = [];
      let prior = counters;
      if (wrongDevice) {
        const collision = await write(1, prior, first.ek);
        copies.push(asStub(collision));
        prior = next(collision);
      }
      const v2 = await write(2, prior, first.ek);
      const v3 = await write(3, next(v2), scenario === 'HK deletion' ? first.hk : first.ek);
      if (wrongDevice || scenario === 'HK deletion' || scenario === 'revoked')
        copies.push(asStub(v2));
      else copies.push(asStub(v3));
      const deletion =
        scenario === 'missing predecessor' || scenario === 'purged predecessor'
          ? await write(4, next(v3), first.ek)
          : v3;
      const all: Held[] = [
        ...rows(genesis, alice),
        ...rows(first, alice),
        stub(target),
        epochRow,
        ...copies,
        { seq: ++seq, record: deletion, ctx: author.ctx },
      ];
      const result = replayKeyring({
        spaceId: SPACE,
        entries: all,
        self: alice.user,
        ownDevices: new Set([alice.w.deviceId]),
        uekSecret: alice.uek.secretKey,
        isRevokedAbove: (_device, devSeq) => scenario === 'revoked' && devSeq >= v3.devSeq,
        fullResync: true,
        floors: scenario === 'purged predecessor' ? { [alice.w.deviceId]: v3.devSeq } : {},
      });
      const retired = scenario === 'purged predecessor';
      expect(result.verdicts.get(recordHashOf(R.chainLinkOf(epochRow.record)))?.reason).toBe(
        retired ? 'withdrawn' : 'incomplete',
      );
    },
  );

  it('does not let a removed member withdraw their refused keyring row', async () => {
    const genesis = await W.buildGenesis(
      alice.w,
      { spaceId: SPACE, counters: START, seen: {} },
      alice.recipient,
    );
    const first = await W.buildTransition(alice.w, asView(genesis), {
      adds: [{ ...bob.user, role: 'admin', history: 'all' }],
    });
    const removal = await W.buildTransition(alice.w, asView(first), { removes: [bob.user] });
    const raced = await W.buildTransition(bob.w, asView(first, START), {});
    const target = raced.records[0] as R.RecordEnvelope;
    const late = await R.encryptRecord(
      {
        ...R.chainLinkOf(target),
        version: 2,
        epoch: removal.state.epoch,
        devSeq: raced.counters.devSeq + 1,
        prevHash: raced.counters.prevHash,
      },
      {
        payload: null,
        deleted: true,
        seen: {},
        keyringHead: R.keyringHeadOf(R.chainLinkOf(removal.records.at(-1) as R.RecordEnvelope)),
      },
      removal.ek,
      bob.w.store,
    );
    const result = replayKeyring({
      spaceId: SPACE,
      entries: [
        ...rows(genesis, alice),
        ...rows(first, alice),
        ...rows(removal, alice),
        ...rows(raced, bob).map((entry, index) => (index === 0 ? stub(entry) : entry)),
        { seq: ++seq, record: late, ctx: bob.ctx },
      ],
      self: alice.user,
      ownDevices: new Set([alice.w.deviceId]),
      uekSecret: alice.uek.secretKey,
      isRevokedAbove: () => false,
      fullResync: true,
    });
    expect(result.verdicts.get(recordHashOf(R.chainLinkOf(late)))?.reason).not.toBe('withdrawal');
  });

  it('requires a strictly newer applied epoch after a refused withdrawal', () => {
    expect(redoAllowed({ appliedEpoch: 2, afterEpoch: 2, redoneAt: [] })).toBe(false);
    expect(redoAllowed({ appliedEpoch: 3, afterEpoch: 2, redoneAt: [] })).toBe(true);
  });
});
