import * as crypto from '@moneta/crypto';
import { decodeRecord, encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { readPayload } from '../../src/sync/payload.js';
import * as P from '../../src/sync/projection.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;

it('projects signed peer rows through the mirror', async () => {
  const [ledger, other, deviceId] = [id(0), id(1), id(9)];
  const user = { userId: 'u_abc', serverName: 'example.com' };
  const { umk } = crypto.generateUserKeys();
  const store = new crypto.MemoryKeyStore();
  const dskPub = crypto.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const ctx = {
    cert,
    certSig: crypto.signObject(crypto.deviceCertCodec, cert, umk.secretKey),
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
    revocation: crypto.buildRevocationIndex(user, [umk.publicKey], []).index,
  };
  const ek = crypto.generateSpaceKey();
  const mirror = new MemoryLocalStore();
  const views = new P.MemoryDerivedStore();
  const publish = P.createProjector(mirror, views);
  const built = { revision: 0, records: new Map(), members: [] };
  for (const spaceId of [ledger, other])
    await views.replaceSpace(spaceId, { ...built, newerFormat: new Set(), pendingGaps: new Set() });

  let devSeq = 0;
  // The peer serves wire rows; a tampered one must never reach the mirror's winners.
  async function sync(
    spaceId: string,
    recordId: string,
    version: number,
    note: string | null,
    { key = ek, tamper = false } = {},
  ) {
    const fields = { kind: 'transaction', amount: 7, currency: 'USD', occurredAt: 1, note };
    const inner = { deleted: note === null, seen: {}, keyringHead: null };
    const sealed = await crypto.encryptRecord(
      {
        ...{ spaceId, recordId, version, authorDeviceId: deviceId, epoch: 1, schemaVersion: 1 },
        ...{ devSeq: ++devSeq, prevHash: new Uint8Array(32) },
      },
      { ...inner, payload: note === null ? null : fields },
      key,
      store,
    );
    const row = tamper ? { ...sealed, signature: new Uint8Array(64) } : sealed;
    const served = decodeRecord(encodePushRecord(row, inner.deleted));
    if (!served.ok) throw new Error(served.reason);
    const lookup = { held: async () => ctx, fetch: async () => undefined };
    const auth = await authenticateEntry(served.record, lookup);
    const reading =
      auth.status === 'authenticated'
        ? readPayload(auth, {
            ...{ spaceKind: 'ledger', keys: { ek }, canWrite: () => true },
            ...{ verdict: undefined, trustedUmks: [umk.publicKey] },
          })
        : auth;
    const revision = await mirror.transact(spaceId, (draft) => {
      const at = { seq: devSeq, updatedAt: 1, deletedAt: null, receivedAt: 1, dirty: false };
      if (reading.status === 'verified' || reading.status === 'hidden')
        draft.winners.set(recordId, { record: row, state: reading.status, ...at });
      else {
        const rejection = { seq: devSeq, recordId, authorDeviceId: deviceId, receivedAt: 1 };
        draft.rejected.set(String(devSeq), { ...rejection, reason: 'bad_signature' });
      }
      return draft.revision + 1;
    });
    const changes =
      reading.status === 'verified' ? [{ record: row, author: user, inner: reading.inner }] : [];
    await publish(spaceId, { revision, changes });
    return reading.status;
  }
  const text = async (spaceId: string) =>
    [...((await views.read(spaceId))?.records.values() ?? [])].map((e) =>
      e.payload.kind === 'transaction' ? e.payload.note : e.payload.kind,
    );

  await sync(ledger, id(2), 1, 'pho');
  await sync(other, id(2), 1, 'rent');
  await sync(ledger, id(2), 2, 'com tam');
  expect(await text(ledger)).toEqual(['com tam']);
  const unread = { key: crypto.generateSpaceKey() };
  expect(await sync(ledger, id(3), 1, 'secret', unread)).toBe('hidden');
  expect(await sync(ledger, id(4), 1, 'forged', { tamper: true })).toBe('rejected');
  expect(await sync(ledger, id(2), 3, 'forged', { tamper: true })).toBe('rejected');
  expect(await text(ledger)).toEqual(['com tam']);
  await sync(ledger, id(5), 1, 'bun');
  expect(await text(ledger)).toEqual(['com tam', 'bun']);
  expect(await sync(ledger, id(5), 2, 'bun bo', unread)).toBe('hidden');
  expect(await text(ledger)).toEqual(['com tam']);
  expect(await sync(ledger, id(2), 3, null)).toBe('verified');
  expect([await text(ledger), await text(other)]).toEqual([[], ['rent']]);
});
