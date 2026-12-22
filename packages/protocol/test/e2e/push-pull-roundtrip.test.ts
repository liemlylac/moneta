import * as C from '@moneta/crypto';
import { RecordInner } from '@moneta/schema';
import { expect, it } from 'vitest';
import * as S from '../../src/index.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302${n.toString().padStart(8, '0')}`;
const SPACE = id(0);

it('carries signed records through push and pull; a tampered one fails alone', async () => {
  const store = new C.MemoryKeyStore();
  const keys = C.generateUserKeys();
  const ek = C.generateSpaceKey();
  const cert: C.DeviceCert = {
    ...{ userId: 'u_alice', serverName: 'example.com', deviceId: id(1), createdAt: 1 },
    dskPub: C.publicKeyFromJwk(await store.generateSigningKey()),
    securityLevel: store.securityLevel(),
  };
  const inner = { payload: { note: 'x' }, deleted: false, seen: {}, keyringHead: null };
  const header = { spaceId: SPACE, epoch: 0, schemaVersion: 1, authorDeviceId: id(1) };
  const sent = await Promise.all(
    [1, 2].map((n) => {
      const link = { recordId: id(100 + n), version: 1, devSeq: n };
      const prevHash = new Uint8Array(32).fill(n - 1);
      return C.encryptRecord({ ...header, ...link, prevHash }, inner, ek, store);
    }),
  );
  const pushed = JSON.stringify({ records: sent.map((r) => S.encodePushRecord(r, false)) });

  const { records } = S.pushRequestFor(SPACE).parse(JSON.parse(pushed));
  const updatedAt = '2026-08-11T09:12:00.000Z';
  const rows = records.map(({ deleted: _deleted, ...columns }, i) => {
    return { ...columns, seq: i + 1, updatedAt, deletedAt: null };
  });
  const [first] = rows;
  const flipped = (first!.ciphertext.startsWith('A') ? 'B' : 'A') + first!.ciphertext.slice(1);
  rows.push({ ...first!, ciphertext: flipped });
  const page = S.PullPage.parse(
    JSON.parse(JSON.stringify({ records: rows, nextSeq: 3, hasMore: false })),
  );

  const author = { ...cert, umkPub: keys.umk.publicKey, trust: 'pinned' as const };
  const certSig = C.signObject(C.deviceCertCodec, cert, keys.umk.secretKey);
  const read = (value: unknown) => {
    const pulled = S.parsePullEntry(value, SPACE);
    if (!pulled.ok) throw new Error(pulled.reason);
    const decoded = S.decodeRecord(pulled.entry);
    if (!decoded.ok) throw new Error(decoded.reason);
    const context = { cert, certSig, author, keys: [ek], canWrite: () => true };
    const reading = C.verifyRecord(decoded.record, context);
    if (reading.status !== 'verified') throw new Error(reading.status);
    return RecordInner.parse(reading.inner);
  };

  const [one, two, tampered] = page.records;
  expect([read(one), read(two)]).toEqual([inner, inner]);
  expect(() => read(tampered)).toThrow('bad_signature');
});
