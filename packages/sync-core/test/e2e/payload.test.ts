import * as crypto from '@moneta/crypto';
import { decodeRecord, encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { authenticateEntry, type AuthorContext } from '../../src/local/authorship.js';
import { indexLinks } from '../../src/local/chain.js';
import { readPayload } from '../../src/sync/payload.js';

it('reads a replayed epoch from peer rows', async () => {
  const self = { userId: 'u_abc', serverName: 'example.com' };
  const spaceId = '01890a5d-ac96-774b-bcce-b302099a0001';
  const deviceId = '01890a5d-ac96-774b-bcce-b302099a0002';
  const { umk, uek } = crypto.generateUserKeys();
  const store = new crypto.MemoryKeyStore();
  const dskPub = crypto.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...self, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...self, uekPub: uek.publicKey };
  const author = { ...self, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx: AuthorContext = {
    author,
    cert,
    certSig: crypto.signObject(crypto.deviceCertCodec, cert, umk.secretKey),
    revocation: crypto.buildRevocationIndex(self, [umk.publicKey], []).index,
  };
  const space = { spaceId, counters: { devSeq: 0, prevHash: new Uint8Array(32) }, seen: {} };
  const uekBindingSig = crypto.signObject(crypto.uekBindingCodec, binding, umk.secretKey);
  const recipient = { ...author, ...binding, uekBindingSig };
  const genesis = await crypto.buildGenesis({ store, deviceId, user: self }, space, recipient);
  const wire = genesis.records.map((row) => encodePushRecord(row, false));
  const peer = async (): Promise<unknown[]> => wire;
  const lookup = { held: async () => ctx, fetch: async () => undefined };
  const held = [];
  for (const value of await peer()) {
    const decoded = decodeRecord(value);
    if (!decoded.ok) throw new Error(decoded.reason);
    const auth = await authenticateEntry(decoded.record, lookup);
    if (auth.status === 'rejected') throw new Error(auth.reason);
    held.push({ ...auth, entry: decoded.record });
  }
  const links = held.map(({ link }) => link);
  expect(indexLinks(spaceId, links).conflicts).toEqual([]);
  const replay = crypto.replayKeyring({
    ...{ spaceId, self, ownDevices: new Set([deviceId]), uekSecret: uek.secretKey },
    ...{ isRevokedAbove: () => false, fullResync: true },
    entries: held.map(({ entry: record, ctx }, i) => ({ seq: i + 1, record, ctx })),
  });
  const row = held.at(-1);
  const epoch = replay.chain[0];
  if (!row || !epoch?.bundle) throw new Error('missing replay result');
  const verdict = replay.records.get(row.entry.recordId + '/1');
  expect(verdict?.state).toBe('applied');
  const result = readPayload(row, {
    ...{ spaceKind: 'ledger', keys: epoch.bundle, verdict, trustedUmks: [umk.publicKey] },
    canWrite: (user, at) =>
      at === epoch.state.epoch && epoch.state.members.has(crypto.memberKey(user)),
  });
  expect(result).toMatchObject({ status: 'verified', keyClass: 'k_pub' });
});
