import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { base64url, fromBase64url } from '../src/dpop.js';
import { lp, pad, text, uint } from '../src/encoding.js';
import * as H from '../src/history.js';
import { sealBase } from '../src/hpke.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../src/identity.js';
import { uekBindingCodec, type UserRef } from '../src/identity.js';
import * as K from '../src/keyring.js';
import * as W from '../src/keyring-writer.js';
import * as R from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';

afterEach(() => vi.restoreAllMocks());

const SPACE = '01890a5d-ac96-774b-bcce-b30200000b40';
async function person(name: string, n: number) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = generateUserKeys();
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000040${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const uekPub = uek.publicKey;
  const uekBindingSig = signObject(uekBindingCodec, { ...user, uekPub }, umk.secretKey);
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
  const recipient: K.BundleRecipient = { ...author, uekPub, uekBindingSig };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type Person = Awaited<ReturnType<typeof person>>;
const people = await Promise.all(['ann', 'ben', 'kim', 'lee', 'max'].map(person));
const [F, B, KIM, L, M] = people as [Person, Person, Person, Person, Person];

const rid = (i: number) => `01890a5d-ac96-774b-bcce-b3020000050${String(i)}`;
const [P, BUDGET, T20, OLD, NEWEST] = [rid(1), rid(2), rid(3), rid(4), rid(5)];
const usd = (amount: number) => ({ currency: 'USD', amount });
const tx = (amount: number, note = 'n') => ({ kind: 'transaction', ...usd(amount), note });
const budget = (amount: number) => ({ kind: 'budget', ...usd(amount), period: 'weekly' });
const limits = { schemaVersion: 1, maxRecordSize: 65_536 };
const idle = { warnings: [], pendingPushes: 0 };
const last = <T>(items: readonly T[]) => items[items.length - 1] as T;

type Reading = { author: UserRef; payload?: unknown; underHk?: boolean };

class World {
  records: R.RecordEnvelope[] = [];
  states: K.KeyringState[] = [];
  bundles: Required<K.Bundle>[] = [];
  private head!: R.ChainLink;
  private counters = new Map<Person, W.Counters>();

  static async create() {
    const world = new World();
    const counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
    const space = { spaceId: SPACE, counters, seen: {} };
    world.applied(F, await W.buildGenesis(F.w, space, F.recipient));
    return world;
  }

  view(p: Person): W.KeyringView & H.HistoryView {
    const counters = this.counters.get(p) ?? { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
    const recipients = people.map((x) => x.recipient);
    const space = { spaceId: SPACE, seen: {}, counters, recipients, parent: this.head };
    return { ...space, state: last(this.states), ...last(this.bundles) };
  }

  push(p: Person, built: W.Built) {
    this.records.push(...built.records);
    this.counters.set(p, built.counters);
    return built.records;
  }

  private applied(p: Person, t: W.BuiltTransition) {
    this.push(p, t);
    this.head = R.chainLinkOf(last(t.records));
    this.states.push(t.state);
    this.bundles.push({ ek: t.ek, hk: t.hk });
  }

  async change(by: Person, change: W.KeyringChange) {
    this.applied(by, await W.buildTransition(by.w, this.view(by), change));
  }

  async role(by: Person, target: UserRef, role: K.Role) {
    const change = await W.buildRoleChange(by.w, this.view(by), target, role);
    this.push(by, change.role);
    this.applied(by, change.transition);
  }

  join(p: Person, history: 'all' | 'from-join', role: K.Role = 'member', by = F) {
    return this.change(by, { adds: [{ ...p.user, role, history }] });
  }

  private versions(recordId: string) {
    return this.records.filter((r) => r.recordId === recordId);
  }

  // Version 1 is held by whoever writes here; `payload: null` deletes.
  async write(
    by: Person,
    recordId: string,
    payload: { kind: string } | null,
    over: Partial<H.Edit> & { view?: H.HistoryView } = {},
  ) {
    const held = this.versions(recordId);
    const { view = this.view(by), ...change } = over;
    const version = Math.max(0, ...held.map((r) => r.version)) + 1;
    const originEpoch = held.find((r) => r.version === 1)?.epoch ?? view.state.epoch;
    const edit = { recordId, version, schemaVersion: 1, originEpoch, payload };
    const kind = payload?.kind ?? 'transaction';
    const built = await H.buildEdit(by.w, view, { ...edit, kind, deleted: !payload, ...change });
    return this.push(by, built);
  }

  private readings = new Map<string, ReturnType<World['decrypt']>>();

  private read(record: R.RecordEnvelope, epochs: number) {
    const key = `${String(epochs)} ${base64url(record.signature)}`;
    const held = this.readings.get(key) ?? this.decrypt(record, epochs);
    this.readings.set(key, held);
    return held;
  }

  private decrypt(record: R.RecordEnvelope, epochs: number): Reading {
    const bundle = this.bundles[record.epoch] as Required<K.Bundle>;
    const keys = record.epoch >= epochs ? [K.kPub(SPACE), bundle.ek] : [K.kPub(SPACE)];
    const full = epochs === 0 ? [bundle.hk] : [];
    const author = people.find((p) => p.w.deviceId === record.authorDeviceId) as Person;
    const ctx = { ...author.ctx, canWrite: () => true, keys: [...keys, ...full] };
    try {
      const reading = R.verifyRecord(record, ctx);
      if (reading.status !== 'verified') throw new Error(reading.status);
      const underHk = full.length > 0 && reading.keyIndex === 2;
      return { author: author.user, payload: reading.inner.payload, underHk };
    } catch (error) {
      expect((error as R.RecordError).code).toBe('bad_ciphertext');
      return { author: author.user };
    }
  }

  // LWW per record. `from` = the reader's historyFrom; 0 reads with every EK and HK.
  winners(from: number, received = this.records) {
    const ids = [...new Set(received.map((r) => r.recordId))];
    return ids.map((recordId) => {
      const copies = received.filter((r) => r.recordId === recordId);
      const [top] = [...copies].sort(
        (a, b) => b.version - a.version || (a.authorDeviceId < b.authorDeviceId ? -1 : 1),
      ) as [R.RecordEnvelope];
      const { authorDeviceId, devSeq, epoch, version } = top;
      const oldestHeldEpoch = Math.min(...copies.map((c) => c.epoch));
      const { author, ...content } = this.read(top, from);
      const at = { recordId, authorDeviceId, devSeq, epoch, oldestHeldEpoch };
      return { ...at, ...content, version, author };
    });
  }

  admission(member: Person, inviter = F): H.VerifiedAdmission {
    const historyFrom = [...this.states]
      .reverse()
      .map((state) => state.members.get(K.memberKey(member.user))?.historyFrom)
      .find((value) => value !== undefined);
    const record = this.records.find(
      (r) => r.epoch === historyFrom && this.read(r, 0).payload !== undefined && isEpoch(r),
    ) as R.RecordEnvelope;
    const admissionHash = R.keyringHeadOf(R.chainLinkOf(record)).hash;
    const at = { historyFrom: historyFrom as number, admissionHash };
    return {
      ...member.user,
      ...at,
      inviter: inviter.user,
      authorDeviceId: record.authorDeviceId,
      devSeq: record.devSeq,
      position: H.fromJoinPosition(
        [...(this.states[historyFrom as number]?.members.values() ?? [])].filter(
          (m) => m.historyFrom === historyFrom,
        ),
        member.user,
      ),
    };
  }

  snapshots(from: number, received = this.records): H.SnapshotRecord[] {
    return this.winners(from, received).flatMap((w) => {
      const payload = w.payload as H.OpeningSnapshotPayload | null | undefined;
      if (payload?.kind !== 'opening_snapshot') return [];
      return [{ ...w, payload, state: this.states[w.epoch] as K.KeyringState }];
    });
  }

  content(member: Person) {
    const { historyFrom } = this.admission(member);
    const cut = H.snapshotCut(this.records);
    return { ...limits, ...H.snapshotContents(this.winners(0), historyFrom), cut };
  }

  async first(member: Person, by = F, over: object = {}) {
    const input = { ...this.content(member), ...over };
    return this.push(by, await H.buildOpeningSnapshot(by.w, this.view(by), member.user, input));
  }

  live(member: Person) {
    const admission = this.admission(member);
    return H.acceptOpeningSnapshot(admission, this.snapshots(admission.historyFrom));
  }

  async repair(member: Person, by = F, over: object = {}) {
    const [winner] = this.live(member) as [H.LiveSnapshot];
    const input = { ...this.content(member), ...idle, ...over };
    return this.push(
      by,
      await H.buildSnapshotUpdate(by.w, this.view(by), winner, this.admission(member), input),
    );
  }

  see(member: Person, received = this.records, over: Partial<H.ViewInput> = {}) {
    const admission = this.admission(member);
    const view = H.walletView({
      ...{ spaceId: SPACE, uekSecret: member.uek.secretKey, admission, warnings: [] },
      snapshots: this.snapshots(admission.historyFrom, received),
      winners: this.winners(admission.historyFrom, received),
      held: received,
      ...over,
    });
    const budgets = view.config.budgets.map((b) => b.amount);
    return { ...view, usd: view.balances.get('USD') ?? 0n, budgets };
  }

  full() {
    const transactions = this.winners(0).flatMap((w) => {
      const p = w.payload as (H.Money & { kind: string }) | null | undefined;
      return p?.kind === 'transaction' ? [p] : [];
    });
    return H.balanceOf({ transactions }).get('USD') ?? 0n;
  }
}
const isEpoch = (r: R.RecordEnvelope) => {
  try {
    const ctx = people.find((p) => p.w.deviceId === r.authorDeviceId)?.ctx as Person['ctx'];
    R.verifyRecord(r, { ...ctx, canWrite: () => true, keys: [K.kPub(SPACE)] });
    return true;
  } catch {
    return false;
  }
};

// F and B hold the full history; P = 100 and a budget of 50 exist before Kim joins from-join.
type Setup = { role?: K.Role; hidden?: boolean; first?: boolean };
async function joined({ role = 'member', hidden = true, first = true }: Setup = {}) {
  const world = await World.create();
  await world.join(B, 'all', 'admin');
  if (hidden) {
    await world.write(F, P, tx(100));
    await world.write(F, BUDGET, budget(50));
  }
  await world.join(KIM, 'from-join', role);
  const v1 = first ? await world.first(KIM) : [];
  return { world, v1 };
}

const confirmed = { balanceConfirmed: true, configConfirmed: true, issues: [] };
const unconfirmed = (...issues: H.ViewIssue[]) => ({ balanceConfirmed: false, issues });
function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items];
  return items.flatMap((x, i) =>
    permutations(items.filter((_, j) => j !== i)).map((rest) => [x, ...rest]),
  );
}
// Any arrival order of `late` ends in the same view, and no step confirms a wrong balance.
function inAnyOrder(world: World, late: R.RecordEnvelope[], right: bigint[]) {
  const early = world.records.filter((r) => !late.includes(r));
  const end = world.see(KIM);
  for (const order of permutations(late))
    for (let n = 0; n <= order.length; n++) {
      const view = world.see(KIM, [...early, ...order.slice(0, n)]);
      if (view.balanceConfirmed) expect(right).toContain(view.usd);
      if (n === order.length) expect(view).toEqual(end);
    }
}

describe('worked examples (spaces.md § Snapshot selection and cutoff)', { timeout: 30_000 }, () => {
  it('admission: the joiner shows the hidden 100 and budget 50', async () => {
    const { world } = await joined();
    expect([world.full(), world.see(KIM)]).toMatchObject([
      100n,
      { ...confirmed, usd: 100n, budgets: [50] },
    ]);
  });

  it('a same-epoch +20 arriving before version 1 is unconfirmed, then 120', async () => {
    const { world, v1 } = await joined();
    const added = await world.write(B, T20, tx(20));
    const without = world.records.filter((r) => !v1.includes(r));
    expect(world.see(KIM, without)).toMatchObject({ ...unconfirmed('no_snapshot'), usd: 20n });
    expect([world.full(), world.see(KIM)]).toMatchObject([120n, { ...confirmed, usd: 120n }]);
    inAnyOrder(world, [...v1, ...added], [120n, 100n]);
  });

  it('two eligible ids are unconfirmed in either order; after cleanup 120', async () => {
    const { world, v1 } = await joined();
    await world.write(F, T20, tx(20));
    await expect(world.first(KIM)).rejects.toMatchObject({ code: 'not_inviter' });
    expect(world.live(KIM).map((r) => r.recordId)).toEqual([v1[0]?.recordId]);
    expect(world.see(KIM)).toMatchObject({ ...confirmed, usd: 120n });
    const admission = world.admission(KIM);
    const [firstSnapshot] = world.snapshots(1);
    const secondId = { ...firstSnapshot!, recordId: NEWEST, version: 2 };
    for (const order of [
      [...world.snapshots(1), secondId],
      [secondId, ...world.snapshots(1)],
    ]) {
      expect(
        H.acceptOpeningSnapshot(admission, order)
          .map((r) => r.recordId)
          .sort(),
      ).toEqual([v1[0]?.recordId, secondId.recordId].sort());
      const view = world.see(KIM, world.records, { snapshots: order });
      expect(view.balanceConfirmed).toBe(false);
      expect(view.issues).toContain('two_snapshots');
    }
  });

  it('two concurrent hidden edits, 130 winning: unconfirmed, then 150', async () => {
    const { world } = await joined();
    await world.write(F, T20, tx(20));
    const bens = await world.write(B, P, tx(110), { version: 2 });
    const anns = await world.write(F, P, tx(130), { version: 2 });
    expect([world.full(), world.see(KIM)]).toMatchObject([
      150n,
      { ...unconfirmed('hidden_beyond_cut'), usd: 120n },
    ]);
    const repair = await world.repair(KIM);
    expect(world.see(KIM)).toMatchObject({ ...confirmed, usd: 150n });
    inAnyOrder(world, [...bens, ...anns, ...repair], [120n, 150n]);
  });

  it.each([
    ['a hidden budget edit', BUDGET, budget(60), 100n, 60],
    ['a note-only hidden edit', P, tx(100, 'lunch'), 100n, 50],
    ['a deletion', P, null, 0n, 50],
  ])('%s is unconfirmed, then the full-history view', async (_, id, payload, usdAfter, cap) => {
    const { world } = await joined();
    await world.write(B, id, payload);
    expect(world.see(KIM)).toMatchObject(unconfirmed('hidden_beyond_cut'));
    await world.repair(KIM, B);
    expect([world.full(), world.see(KIM)]).toMatchObject([
      usdAfter,
      { ...confirmed, usd: usdAfter, budgets: [cap] },
    ]);
  });

  it('a deletion of P leaves 20', async () => {
    const { world } = await joined();
    await world.write(F, T20, tx(20));
    await world.write(F, P, null);
    expect(world.see(KIM)).toMatchObject(unconfirmed('hidden_beyond_cut'));
    await world.repair(KIM);
    expect([world.full(), world.see(KIM)]).toMatchObject([20n, { ...confirmed, usd: 20n }]);
  });

  it('an old-epoch write found late ends confirmed', async () => {
    const world = await World.create();
    await world.join(B, 'all', 'admin');
    await world.write(F, P, tx(100));
    const stale = world.view(B);
    await world.join(KIM, 'from-join');
    await world.first(KIM);
    await world.write(B, OLD, tx(10), { view: stale });
    expect(world.see(KIM)).toMatchObject({ ...unconfirmed('hidden_beyond_cut'), usd: 100n });
    await world.repair(KIM);
    expect([world.full(), world.see(KIM)]).toMatchObject([110n, { ...confirmed, usd: 110n }]);
    expect(world.live(KIM)[0]?.payload.coveredIds).toEqual([]);
  });

  it('replays a record that comes back: 150, never 280', async () => {
    const { world } = await joined({ hidden: false });
    await world.write(F, P, tx(130));
    await world.write(F, T20, tx(20));
    expect([world.full(), world.see(KIM)]).toMatchObject([150n, { ...confirmed, usd: 150n }]);

    await world.join(L, 'from-join');
    await world.write(F, P, tx(130, 'note'));
    expect(world.see(KIM)).toMatchObject(unconfirmed('hidden_beyond_cut'));
    await world.repair(KIM);
    expect(world.live(KIM)[0]?.payload).toMatchObject({ coveredIds: [P] });
    expect(world.see(KIM)).toMatchObject({ ...confirmed, usd: 150n });

    await world.change(F, { removes: [L.user] });
    await world.write(F, P, tx(130, 'again'));
    expect(world.see(KIM)).toMatchObject({ ...unconfirmed('listed_beyond_cut'), usd: 150n });
    await world.repair(KIM);
    expect(world.live(KIM)[0]?.payload).toMatchObject({ coveredIds: [] });
    expect(world.see(KIM)).toMatchObject({ ...confirmed, usd: 150n });
  });

  it('ignores a lower-id later snapshot from a demoted inviter and keeps the genuine balance', async () => {
    const { world } = await joined();
    const [genuine] = world.live(KIM) as [H.LiveSnapshot];
    await world.role(B, F.user, 'member');
    const demotedState = last(world.states);
    const lowerId: H.SnapshotRecord = {
      ...genuine,
      recordId: rid(0),
      version: genuine.version + 1,
      state: demotedState,
      author: F.user,
    };
    expect(world.see(KIM, world.records, { snapshots: [lowerId, genuine] })).toMatchObject({
      ...confirmed,
      usd: 100n,
    });
  });

  // EC-288: a fresh device keeps the old amount only if the deletion can be purged.
  it('never purges a deletion while a from-join member exists', async () => {
    const { world } = await joined({ hidden: false });
    await world.write(F, P, tx(130));
    await world.join(L, 'from-join');
    await world.write(F, P, tx(130, 'note'));
    await world.repair(KIM);
    await world.change(F, { removes: [L.user] });
    await world.write(F, P, null);
    expect(H.purgeHint(last(world.states), true)).toBe(false);
    expect(world.see(KIM)).toMatchObject({ ...unconfirmed('listed_beyond_cut'), usd: 130n });
    await world.repair(KIM);
    expect(world.see(KIM)).toMatchObject({ ...confirmed, usd: 0n });

    const alone = world.states[0] as K.KeyringState;
    expect([H.purgeHint(alone, true), H.purgeHint(alone, false)]).toEqual([true, false]);
  });
});

describe('sealed balances', () => {
  const sealedFor = (world: World, record: R.RecordEnvelope | undefined) => {
    const found = world.snapshots(0).find((s) => s.recordId === record?.recordId);
    const payload = found?.payload as H.OpeningSnapshotPayload;
    return { spaceId: SPACE, recordId: found?.recordId as string, version: 1, payload };
  };

  it('opens for the member and each full-history member, not for a later one', async () => {
    const { world, v1 } = await joined();
    const at = sealedFor(world, v1[0]);
    await world.join(L, 'from-join');
    await world.join(M, 'all');
    for (const p of [F, B, KIM])
      expect(H.openBalances(p.uek.secretKey, p.user, at)).toEqual([usd(100)]);
    for (const p of [L, M]) {
      expect(H.openBalances(p.uek.secretKey, p.user, at)).toBeUndefined();
      expect(H.openBalances(p.uek.secretKey, KIM.user, at)).toBeUndefined();
    }
    expect(at.payload.sealedBalances).toHaveLength(3);
  });

  const info = (at: { spaceId: string; recordId: string; version: number }, to: UserRef, v = 2) =>
    lp(
      ...[text('moneta:opening-balance:v2'), text(at.spaceId), text(at.recordId)],
      ...[uint(at.version), uint(v), text(to.userId), text(to.serverName)],
    );
  const at = { spaceId: SPACE, recordId: P, version: 3 };
  const sealed = (plaintext: Uint8Array, seal = info(at, KIM.user), marker = 2) => {
    const out = sealBase(KIM.uek.publicKey, seal, new Uint8Array(0), plaintext);
    const entry = { ...KIM.user, enc: base64url(out.enc), ct: base64url(out.ciphertext) };
    const payload = { balanceSealVersion: marker, sealedBalances: [entry] };
    return { ...at, payload: payload as H.OpeningSnapshotPayload };
  };
  const opened = (x: ReturnType<typeof sealed>) => H.openBalances(KIM.uek.secretKey, KIM.user, x);
  const good = pad(text(JSON.stringify([usd(7)])));

  it('opens the wire form of the spec and binds every info field', () => {
    expect(opened(sealed(good))).toEqual([usd(7)]);
    const other = { userId: 'u_eve', serverName: 'b.example' };
    for (const wrong of [
      info({ ...at, spaceId: P }, KIM.user),
      info({ ...at, recordId: T20 }, KIM.user),
      info({ ...at, version: 4 }, KIM.user),
      info(at, KIM.user, 3),
      info(at, { ...KIM.user, userId: other.userId }),
      info(at, { ...KIM.user, serverName: other.serverName }),
    ])
      expect(opened(sealed(good, wrong))).toBeUndefined();
  });

  const json = (value: unknown) => pad(text(JSON.stringify(value)));
  it.each([
    ['unpadded bytes', sealed(text(JSON.stringify([usd(7)])))],
    ['bytes that are not JSON', sealed(pad(text('[')))],
    ['bytes that are not UTF-8', sealed(pad(Uint8Array.of(0xff)))],
    ['an object', sealed(json({ currency: 'USD', amount: 7 }))],
    ['a float', sealed(json([usd(0.5)]))],
    ['an unsafe integer', sealed(json([usd(2 ** 53)]))],
    ['a bad currency', sealed(json([{ currency: 'usd', amount: 1 }]))],
    ['an extra key', sealed(json([{ ...usd(1), x: 1 }]))],
    ['a number item', sealed(json([1]))],
    ['a duplicate currency', sealed(json([usd(1), usd(2)]))],
    [
      '101 currencies',
      sealed(json(Array.from({ length: 101 }, (_, i) => ({ ...usd(i), currency: code(i) })))),
    ],
    ['another marker', sealed(good, info(at, KIM.user), 3)],
  ])('reports %s as unreadable', (_, x) => {
    expect(opened(x)).toBeUndefined();
  });

  it('reports a malformed enc or ct as unreadable, and unconfirms the view', async () => {
    const x = sealed(good);
    const [entry] = x.payload.sealedBalances as [H.OpeningSnapshotPayload['sealedBalances'][0]];
    for (const change of [{ enc: '!' }, { ct: '!' }, { enc: 'AAAA' }]) {
      const payload = { ...x.payload, sealedBalances: [{ ...entry, ...change }] };
      expect(opened({ ...x, payload })).toBeUndefined();
    }
    const { world } = await joined();
    const view = world.see(KIM, world.records, { uekSecret: L.uek.secretKey });
    expect(view).toMatchObject({ ...unconfirmed('balances_unreadable'), usd: 0n });
  });

  it('pads the balances to a block of 256 bytes', async () => {
    const { world } = await joined();
    const many = Array.from({ length: 100 }, (_, i) => ({ ...usd(1), currency: code(i) }));
    await world.repair(KIM, F, { balances: many });
    const lengths = world.snapshots(0).flatMap((s) => s.payload?.sealedBalances ?? []);
    const long = lengths.map((e) => (fromBase64url(e.ct)?.length ?? 0) - 16);
    expect(long.every((n) => n > 256 && n % 256 === 0)).toBe(true);
  });
});
function code(i: number) {
  return `A${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`;
}

describe('acceptOpeningSnapshot', () => {
  const state = (epoch: number, members: K.Member[]): K.KeyringState => ({
    ...K.emptyKeyringState(),
    epoch,
    members: new Map(members.map((m) => [K.memberKey(m), m])),
  });
  const admins = state(2, [
    { ...F.user, role: 'admin' },
    { ...B.user, role: 'member' },
    { ...KIM.user, role: 'admin', historyFrom: 2 },
  ]);
  const admission = {
    ...KIM.user,
    historyFrom: 2,
    admissionHash: 'h',
    inviter: F.user,
    authorDeviceId: F.w.deviceId,
    devSeq: 4,
    position: 2,
  };
  const payload = { ...KIM.user, historyFrom: 2, admissionHash: 'h' } as H.OpeningSnapshotPayload;
  const record = {
    recordId: P,
    version: 2,
    epoch: 2,
    author: F.user,
    authorDeviceId: F.w.deviceId,
    devSeq: 8,
    state: admins,
    payload,
  };
  const accepts = (over: Partial<H.SnapshotRecord>) =>
    H.acceptOpeningSnapshot(admission, [{ ...record, ...over }]).length === 1;

  it('takes eligible later signers and the inviter device at its reserved position', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ version: 1, devSeq: 6 })).toBe(true);
    const demoted = state(2, [{ ...F.user, role: 'member' }]);
    expect(accepts({ version: 1, devSeq: 6, state: demoted })).toBe(false);
    expect(accepts({ version: 1, devSeq: 6, author: B.user })).toBe(false);
    expect(accepts({ version: 1, devSeq: 5 })).toBe(false);
    expect(accepts({ version: 1, devSeq: 6, authorDeviceId: B.w.deviceId })).toBe(false);
    expect(accepts({ version: 2, author: KIM.user, state: admins })).toBe(false);
    expect(
      accepts({ version: 2, author: F.user, state: state(2, [{ ...F.user, role: 'member' }]) }),
    ).toBe(false);
  });

  it.each<[string, Partial<H.SnapshotRecord>]>([
    ['a non-admin', { author: B.user }],
    ['a from-join admin', { author: KIM.user }],
    ['a non-member', { author: L.user }],
    ['a demoted inviter, version 2', { state: state(2, [{ ...F.user, role: 'member' }]) }],
    ['another member', { payload: { ...payload, userId: L.user.userId } }],
    ['another server', { payload: { ...payload, serverName: 'b.example' } }],
    ['another historyFrom', { payload: { ...payload, historyFrom: 1 } }],
    ['another admission hash', { payload: { ...payload, admissionHash: 'x' } }],
    ['an epoch before the admission', { epoch: 1, state: state(1, [...admins.members.values()]) }],
    ['a state of another epoch', { epoch: 3 }],
    ['a deletion', { payload: null }],
  ])('refuses %s', (_, over) => {
    expect(accepts(over)).toBe(false);
  });

  it('refuses a stub and orders the live ids', () => {
    const { payload: _, ...stub } = record;
    expect(H.acceptOpeningSnapshot(admission, [stub])).toEqual([]);
    const ids = [T20, P, BUDGET].map((recordId) => ({ ...record, recordId }));
    const live = H.acceptOpeningSnapshot(admission, ids);
    expect(live.map((r) => r.recordId)).toEqual([P, BUDGET, T20]);
  });

  it('assigns separate reserved positions to two from-join members admitted together', async () => {
    const world = await World.create();
    await world.change(F, {
      adds: [
        { ...KIM.user, role: 'member', history: 'from-join' },
        { ...L.user, role: 'member', history: 'from-join' },
      ],
    });
    const kimAdmission = world.admission(KIM);
    const leeAdmission = world.admission(L);
    expect([kimAdmission.position, leeAdmission.position].sort()).toEqual([1, 2]);
    expect(kimAdmission.devSeq + kimAdmission.position).not.toBe(
      leeAdmission.devSeq + leeAdmission.position,
    );
  });
});

describe('walletView', () => {
  it.each(['W5', 'W23'])('is unconfirmed under %s', async (warning) => {
    const { world } = await joined();
    const view = world.see(KIM, world.records, { warnings: [warning] });
    expect(view).toMatchObject({ ...unconfirmed('integrity_warning'), usd: 100n });
    expect(world.see(KIM, world.records, { warnings: ['W1'] })).toMatchObject(confirmed);
  });

  it('is unconfirmed until every cut entry is held or below a purge floor', async () => {
    const { world } = await joined();
    const { deviceId } = F.w;
    const held = world.records.filter((r) => r.authorDeviceId !== deviceId || r.devSeq !== 1);
    expect(world.see(KIM, world.records, { held })).toMatchObject(unconfirmed('cut_not_held'));
    const floors = { [deviceId]: 1 };
    expect(world.see(KIM, world.records, { held, floors })).toMatchObject(confirmed);
  });

  it('is unconfirmed with an incomplete list, and only the config is with a stale one', async () => {
    const { world } = await joined();
    const [snapshot] = world.snapshots(1) as [H.LiveSnapshot];
    const with_ = (change: Partial<H.OpeningSnapshotPayload>) =>
      world.see(KIM, world.records, {
        snapshots: [{ ...snapshot, payload: { ...snapshot.payload, ...change } }],
      });
    expect(with_({ coveredIdsComplete: false })).toMatchObject(unconfirmed('ids_incomplete'));
    expect(with_({ configStale: true })).toMatchObject({
      ...confirmed,
      configConfirmed: false,
    });
  });

  it('lets a readable copy replace, add and remove config entries, unless its id is listed', async () => {
    const { world } = await joined();
    const [snapshot] = world.snapshots(1) as [H.LiveSnapshot];
    const meta = { recordId: OLD, name: 'Home', baseCurrency: 'USD' };
    const category = { recordId: P, name: 'Food' };
    const budgets = [{ recordId: BUDGET, ...usd(50), period: 'weekly' as const }];
    const config = { walletMeta: meta, categories: [category], budgets };
    const at = { authorDeviceId: F.w.deviceId, devSeq: 1, epoch: 2 };
    const see = (winners: H.Winner[], coveredIds: string[] = []) =>
      world.see(KIM, world.records, {
        winners,
        snapshots: [{ ...snapshot, payload: { ...snapshot.payload, config, coveredIds } }],
      }).config;
    const winners = [
      { ...at, recordId: BUDGET, payload: budget(70) },
      { ...at, recordId: P, payload: null },
      { ...at, recordId: OLD, payload: null },
      { ...at, recordId: NEWEST, payload: { kind: 'category', name: 'Rent', icon: 'i' } },
      { ...at, recordId: T20, payload: { kind: 'wallet_meta', name: 'Trip', baseCurrency: 'USD' } },
    ];
    expect(see(winners)).toEqual({
      walletMeta: { recordId: T20, name: 'Trip', baseCurrency: 'USD' },
      categories: [{ recordId: NEWEST, name: 'Rent', icon: 'i' }],
      budgets: [{ recordId: BUDGET, ...usd(70), period: 'weekly' }],
    });
    expect(see(winners, [BUDGET, P, OLD, NEWEST, T20])).toEqual(config);
    const deletions = [BUDGET, OLD].map((recordId) => ({ ...at, recordId, payload: null }));
    expect(see(deletions)).toEqual({ categories: [category], budgets: [] });
    const metas = [T20, NEWEST].map((recordId) => ({
      ...at,
      recordId,
      payload: { kind: 'wallet_meta', name: recordId, baseCurrency: 'USD' },
    }));
    for (const order of [metas, [...metas].reverse()])
      expect(see(order).walletMeta?.recordId).toBe(NEWEST);
    const hidden = winners.map((w) => ({ ...w, epoch: 0 }));
    expect(see(hidden)).toEqual(config);
  });

  it('counts a readable unlisted transaction on top of the snapshot', async () => {
    const { world } = await joined();
    const at = { authorDeviceId: F.w.deviceId, recordId: OLD, devSeq: 1, epoch: 2 };
    const view = world.see(KIM, world.records, { winners: [{ ...at, payload: tx(30) }] });
    expect(view.usd).toBe(130n);
  });

  it('never counts a readable copy of a listed id, within the cut or beyond it', async () => {
    const { world } = await joined();
    const [snapshot] = world.snapshots(1) as [H.LiveSnapshot];
    const payload = { ...snapshot.payload, coveredIds: [OLD] };
    const at = { authorDeviceId: F.w.deviceId, recordId: OLD, epoch: 2, payload: tx(30) };
    for (const devSeq of [1, 99]) {
      const winners = [{ ...at, devSeq }];
      const view = world.see(KIM, world.records, {
        winners,
        snapshots: [{ ...snapshot, payload }],
      });
      expect(view.usd).toBe(100n);
      expect(view.issues).toEqual(devSeq === 1 ? [] : ['listed_beyond_cut']);
    }
  });
});

describe('snapshotContents, snapshotCut and snapshotOutdated', () => {
  const at = { authorDeviceId: 'd', devSeq: 1, epoch: 2 };
  const w = (recordId: string, over: Partial<H.Winner>): H.Winner => ({ ...at, recordId, ...over });

  it('covers what the member cannot open and lists only ids that can come back', () => {
    const winners = [
      w('a', { epoch: 1, payload: tx(1) }),
      w('b', { underHk: true, payload: tx(2) }),
      w('c', { underHk: true, payload: tx(4), oldestHeldEpoch: 1 }),
      w('d', { payload: tx(8) }),
      w('e', { underHk: true, payload: null }),
      w('f', { underHk: true, payload: { kind: 'message' } }),
      w('g', { underHk: true, payload: { kind: 'category', name: 'x' } }),
      w('h', {}),
    ];
    expect(H.snapshotContents(winners, 2)).toEqual({
      balances: [usd(7)],
      config: { categories: [{ recordId: 'g', name: 'x' }], budgets: [] },
      coveredIds: ['b', 'e', 'g', 'h'],
    });
  });

  it('refuses a sum outside the safe integers', () => {
    const big = Number.MAX_SAFE_INTEGER;
    const winners = ['a', 'b'].map((id) => w(id, { epoch: 0, payload: tx(big) }));
    expect(() => H.snapshotContents(winners, 1)).toThrow('bad_amount');
  });

  it('cuts at the first gap or unread copy, above the purge floor', () => {
    const held = (authorDeviceId: string, ...seqs: number[]) =>
      seqs.map((devSeq) => ({ authorDeviceId, devSeq }));
    const unread = { authorDeviceId: 'e', devSeq: 2, unread: true };
    const all = [...held('a', 1, 2, 4), ...held('b', 5, 6), ...held('c', 2), ...held('e', 1, 3)];
    const floors = { b: 4, d: 3 };
    expect(H.snapshotCut([...all, unread], floors)).toEqual({ a: 2, b: 6, d: 3, e: 1 });
    expect(H.snapshotCut([unread, { ...unread, devSeq: 1 }], { e: 5 })).toEqual({});
  });

  it('tells a hidden copy from a listed one beyond the cut', () => {
    const snapshot = { historyFrom: 2, cut: { d: 1 }, coveredIds: ['a'] };
    const flags = (over: Partial<H.Winner>) =>
      H.snapshotOutdated(snapshot, [w('a', { devSeq: 2, payload: tx(1), ...over })]);
    expect(flags({})).toEqual({ hiddenBeyondCut: false, listedBeyondCut: true });
    expect(flags({ epoch: 1 })).toEqual({ hiddenBeyondCut: true, listedBeyondCut: false });
    expect(flags({ devSeq: 1 })).toEqual({ hiddenBeyondCut: false, listedBeyondCut: false });
    expect(flags({ authorDeviceId: 'z', devSeq: 1, epoch: 1 }).hiddenBeyondCut).toBe(true);
  });
});

describe('snapshot writers', () => {
  async function refuses(code: H.HistoryErrorCode, fn: () => Promise<unknown>) {
    const signs = people.map((p) => vi.spyOn(p.w.store, 'sign'));
    await expect(fn()).rejects.toMatchObject({ code });
    expect(signs.flatMap((s) => s.mock.calls)).toEqual([]);
    vi.restoreAllMocks();
  }
  const open1 =
    (world: World, by: Person, member: Person, over: object = {}) =>
    () =>
      world.first(member, by, over);

  it('writes version 1 only for a from-join admission, from the inviting device', async () => {
    const { world } = await joined({ first: false });
    await world.join(M, 'all');
    await refuses('not_from_join', open1(world, F, KIM));
    await world.join(L, 'from-join');
    await refuses('not_from_join', () =>
      H.buildOpeningSnapshot(F.w, world.view(F), M.user, world.content(L)),
    );
    await refuses('not_inviter', open1(world, B, L));
    await refuses('not_admin', open1(world, M, L));
    const view = { ...world.view(F), parent: { ...world.view(F).parent, epoch: 0 } };
    await refuses('not_inviter', () => H.buildOpeningSnapshot(F.w, view, L.user, world.content(L)));
  });

  it('lets a from-join inviter write version 1 only from a confirmed view', async () => {
    const world = await World.create();
    await world.write(F, P, tx(100));
    await world.join(KIM, 'from-join', 'admin');
    await world.first(KIM);
    await world.join(L, 'from-join', 'member', KIM);
    for (const own of [
      undefined,
      { balanceConfirmed: false, configConfirmed: true },
      { balanceConfirmed: true, configConfirmed: false },
    ])
      await refuses('unconfirmed_view', open1(world, KIM, L, { own }));
    const own = { balanceConfirmed: true, configConfirmed: true };
    expect(await world.first(L, KIM, { own })).toHaveLength(1);
  });

  it('refuses a later version from a from-join or plain member', async () => {
    const { world } = await joined({ role: 'admin' });
    await world.join(M, 'all');
    await refuses('from_join_admin', () => world.repair(KIM, KIM));
    await refuses('not_admin', () => world.repair(KIM, M));
  });

  it('lets a from-join inviter repair a refused first version only while still a room admin', async () => {
    const world = await World.create();
    await world.write(F, P, tx(100));
    await world.join(KIM, 'from-join', 'admin');
    await world.first(KIM);
    await world.join(L, 'from-join', 'member', KIM);
    const own = { balanceConfirmed: true, configConfirmed: true };
    await world.first(L, KIM, { own });
    const admission = world.admission(L, KIM);
    const winner = world.snapshots(admission.historyFrom)[0] as H.LiveSnapshot;
    expect(winner).toMatchObject({
      authorDeviceId: admission.authorDeviceId,
      devSeq: admission.devSeq + admission.position,
      author: KIM.user,
    });
    const refusedAdmission = { ...admission, position: admission.position + 1 };
    expect(H.acceptOpeningSnapshot(refusedAdmission, [winner])).toEqual([]);
    const input = { ...world.content(L), ...idle };
    const repaired = await H.buildSnapshotUpdate(
      KIM.w,
      world.view(KIM),
      winner,
      refusedAdmission,
      input,
    );
    expect(repaired.records[0]?.version).toBe(2);
    const repairedSnapshots = world.snapshots(refusedAdmission.historyFrom, [
      ...world.records,
      ...repaired.records,
    ]);
    expect(H.acceptOpeningSnapshot(refusedAdmission, repairedSnapshots)).toMatchObject([
      { recordId: winner.recordId, version: 2, author: KIM.user },
    ]);

    await world.role(F, KIM.user, 'member');
    await refuses('not_admin', () =>
      H.buildSnapshotUpdate(KIM.w, world.view(KIM), winner, refusedAdmission, input),
    );
  });

  it('refuses an update whose admission hash differs from the accepted snapshot', async () => {
    const { world } = await joined();
    const [winner] = world.live(KIM) as [H.LiveSnapshot];
    const admission = world.admission(KIM);
    const changedAdmission = { ...admission, admissionHash: 'different-hash' };
    await refuses('not_from_join', () =>
      H.buildSnapshotUpdate(F.w, world.view(F), winner, changedAdmission, {
        ...world.content(KIM),
        ...idle,
      }),
    );
  });

  it.each<[string, object]>([
    ['W5', { warnings: ['W5'] }],
    ['W23', { warnings: ['W23'] }],
    ['a queued push', { pendingPushes: 1 }],
  ])('writes no later version with %s', async (_, over) => {
    const { world } = await joined();
    await refuses('blocked_sync', () => world.repair(KIM, F, over));
  });

  it('keeps every cut entry at least at the winner', async () => {
    const { world } = await joined();
    const { cut } = world.content(KIM);
    const lower = { ...cut, [F.w.deviceId]: 1 };
    await refuses('cut_regression', () => world.repair(KIM, F, { cut: lower }));
    await refuses('cut_regression', () => world.repair(KIM, F, { cut: {} }));
  });

  it('stops once the member leaves or has another historyFrom', async () => {
    const { world } = await joined();
    const [winner] = world.live(KIM) as [H.LiveSnapshot];
    const input = { ...world.content(KIM), ...idle };
    const stale = { ...winner, payload: { ...winner.payload, historyFrom: 1 } };
    await refuses('not_from_join', () =>
      H.buildSnapshotUpdate(F.w, world.view(F), stale, world.admission(KIM), input),
    );
    await world.change(F, { removes: [KIM.user] });
    await refuses('not_from_join', () =>
      H.buildSnapshotUpdate(F.w, world.view(F), winner, world.admission(KIM), input),
    );
  });

  it('seals only to a pinned, signed UEK: refuses the member, skips another', async () => {
    const { world } = await joined();
    const [winner] = world.live(KIM) as [H.LiveSnapshot];
    const input = { ...world.content(KIM), ...idle };
    const view = world.view(F);
    const without = (p: Person, change: Partial<K.BundleRecipient>) => ({
      ...view,
      recipients: view.recipients.map((r) =>
        r.userId === p.user.userId ? { ...r, ...change } : r,
      ),
    });
    for (const change of [{ trust: 'untrusted' as const }, { uekPub: L.uek.publicKey }])
      await refuses('untrusted_recipient', () =>
        H.buildSnapshotUpdate(F.w, without(KIM, change), winner, world.admission(KIM), input),
      );
    world.push(
      F,
      await H.buildSnapshotUpdate(
        F.w,
        without(B, { trust: 'untrusted' }),
        winner,
        world.admission(KIM),
        input,
      ),
    );
    const sealed = world.live(KIM)[0]?.payload.sealedBalances.map((e) => e.userId);
    expect(sealed).toEqual([KIM.user.userId, F.user.userId]);
  });

  it('refuses bad money before signing', async () => {
    const { world } = await joined();
    const bad = (over: object) => refuses('bad_amount', () => world.repair(KIM, F, over));
    await bad({ balances: [usd(1), usd(2)] });
    await bad({ balances: [usd(0.5)] });
    for (const b of [usd(-1), usd(0.5), { currency: 'usd', amount: 1 }])
      await bad({ config: { categories: [], budgets: [{ recordId: P, ...b, period: 'weekly' }] } });
  });

  const categories = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ recordId: rid(1), name: `c${String(i)}` }));
  const config = (n: number, m = 0) => ({
    categories: categories(n),
    budgets: Array.from({ length: m }, () => ({ recordId: P, ...usd(1), period: 'weekly' })),
  });
  const ids = (n: number) => Array.from({ length: n }, () => P);
  const balances = Array.from({ length: 101 }, (_, i) => ({ ...usd(1), currency: code(i) }));

  it('refuses a from-join invite whose snapshot exceeds a cap or the record limit', async () => {
    const { world } = await joined({ first: false });
    for (const over of [
      { config: config(201) },
      { config: config(0, 101) },
      { balances },
      { maxRecordSize: 500 },
      { coveredIds: ids(100), maxRecordSize: 3000 },
    ])
      await refuses('too_large', open1(world, F, KIM, over));
    expect(await world.first(KIM, F, { config: config(200, 100) })).toHaveLength(1);
  });

  it('keeps the last config as stale, then drops the ids, when a later version is too big', async () => {
    const { world } = await joined();
    const payload = () => world.live(KIM)[0]?.payload;
    const before = payload()?.config;
    const length = (r: R.RecordEnvelope[]) => r[0]?.ciphertext.length;

    await world.repair(KIM, F, { config: config(201) });
    expect(payload()).toMatchObject({ config: before, configStale: true });
    expect(world.see(KIM)).toMatchObject({ balanceConfirmed: true, configConfirmed: false });

    const stale = await world.repair(KIM, F, { config: config(150), maxRecordSize: 4000 });
    expect(payload()).toMatchObject({ config: before, configStale: true });
    expect(length(stale)).toBeLessThanOrEqual(4000);

    await world.repair(KIM, F, { config: config(1), coveredIds: ids(200), maxRecordSize: 4000 });
    expect(payload()).toMatchObject({ coveredIds: [], coveredIdsComplete: false });
    expect(payload()).toMatchObject({ config: config(1), configStale: false });
    expect(world.see(KIM)).toMatchObject(unconfirmed('ids_incomplete'));

    await world.repair(KIM, F, { config: config(150), coveredIds: ids(200), maxRecordSize: 4000 });
    expect(payload()).toMatchObject({ config: config(1), configStale: true, coveredIds: [] });

    const exact = length(await world.repair(KIM)) as number;
    await world.repair(KIM, F, { maxRecordSize: exact });
    expect(payload()).toMatchObject({ configStale: false, coveredIdsComplete: true });
    await refuses('too_large', () => world.repair(KIM, F, { maxRecordSize: 500 }));
  });
});
