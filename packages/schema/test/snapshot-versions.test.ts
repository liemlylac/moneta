import { expect, it } from 'vitest';
import * as c from '@moneta/crypto';
import { OpeningSnapshotPayload, RecordPayload, SnapshotBalances } from '../src/index.js';

const space = '01890a5d-ac96-774b-bcce-b30200000b41';
const budgetId = '01890a5d-ac96-774b-bcce-b30200000b42';

async function person(userId: string, deviceId: string) {
  const user: c.UserRef = { userId, serverName: 'a.example' };
  const { uek, umk } = c.generateUserKeys();
  const store = new c.MemoryKeyStore();
  const dskPub = c.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const uekBindingSig = c.signObject(
    c.uekBindingCodec,
    { ...user, uekPub: uek.publicKey },
    umk.secretKey,
  );
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const recipient: c.BundleRecipient = { ...author, uekPub: uek.publicKey, uekBindingSig };
  const ctx = { cert, certSig: c.signObject(c.deviceCertCodec, cert, umk.secretKey), author };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}

it('accepts what both writers in packages/crypto write, and the balances they seal', async () => {
  const ann = await person('u_ann', '01890a5d-ac96-774b-bcce-b30200000b43');
  const kim = await person('u_kim', '01890a5d-ac96-774b-bcce-b30200000b44');
  const counters = { devSeq: 0, prevHash: c.GENESIS_PREV_HASH };
  const head = { spaceId: space, counters, seen: {} };
  const genesis = await c.buildGenesis(ann.w, head, ann.recipient);
  const view = {
    ...{ spaceId: space, seen: {}, counters: genesis.counters, state: genesis.state },
    ...{ parent: c.chainLinkOf(genesis.records.at(-1)!), ek: genesis.ek },
    recipients: [ann.recipient, kim.recipient],
  };
  const adds = [{ ...kim.user, role: 'member' as const, history: 'from-join' as const }];
  const invite = await c.buildTransition(ann.w, view, { adds });
  const next = {
    ...{ ...view, state: invite.state, ek: invite.ek, counters: invite.counters },
    parent: c.chainLinkOf(invite.records.at(-1)!),
  };
  const input = {
    ...{ schemaVersion: 1, maxRecordSize: 65_536, coveredIds: [budgetId] },
    balances: [{ currency: 'VND', amount: -250_000 }],
    config: {
      walletMeta: { recordId: budgetId, name: 'Home', baseCurrency: 'VND' },
      categories: [{ recordId: budgetId, name: 'Food' }],
      budgets: [{ recordId: budgetId, amount: 0, currency: 'VND', period: 'weekly' as const }],
    },
    cut: c.snapshotCut(invite.records),
  };

  const read = (built: c.Built) => {
    const [record] = built.records as [c.RecordEnvelope];
    const ctx = { ...ann.ctx, canWrite: () => true, keys: [invite.ek] };
    const reading = c.verifyRecord(record, ctx);
    if (reading.status !== 'verified') throw new Error(reading.status);
    const payload = OpeningSnapshotPayload.parse(reading.inner.payload);
    expect(RecordPayload.parse(reading.inner.payload)).toEqual(payload);
    const at = { spaceId: space, recordId: record.recordId, version: record.version };
    const balances = c.openBalances(kim.uek.secretKey, kim.user, {
      ...at,
      payload: payload as c.OpeningSnapshotPayload,
    });
    expect(SnapshotBalances.parse(balances)).toEqual(input.balances);
    return { ...at, payload: payload as c.OpeningSnapshotPayload };
  };

  const first = read(await c.buildOpeningSnapshot(ann.w, next, kim.user, input));
  const transitionRecord = invite.records.at(-1)!;
  const admission: c.VerifiedAdmission = {
    ...kim.user,
    historyFrom: 1,
    admissionHash: c.keyringHeadOf(c.chainLinkOf(transitionRecord)).hash,
    inviter: ann.user,
    authorDeviceId: transitionRecord.authorDeviceId,
    devSeq: transitionRecord.devSeq,
    position: c.fromJoinPosition([kim.user], kim.user),
  };
  const later = { ...next, counters: { devSeq: 9, prevHash: c.GENESIS_PREV_HASH } };
  const update = { ...input, warnings: [], pendingPushes: 0 };
  const second = read(await c.buildSnapshotUpdate(ann.w, later, first, admission, update));
  expect(second.version).toBe(2);
  expect(second.payload).toMatchObject({ historyFrom: 1, configStale: false });
});
