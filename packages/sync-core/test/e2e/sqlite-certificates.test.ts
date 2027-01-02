import { fixtureDevice } from '../support/device-id.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { mergeDirectory } from '../../src/sync/directory.js';
import { SqliteCertificateStore } from '../../src/sync/sqlite-certificates.js';
import { migrateMirror, SqliteTrustStore } from '../../src/sync/sqlite-mirror.js';
import { openNodeSqlite } from '../support/node-sqlite.js';

it('blocks sealing with W2 when a directory omits a device after restart', async () => {
  const ownUser = { userId: 'u_me', serverName: 'a.example' };
  const user = { ...ownUser, userId: 'u_bob' };
  const { umk, uek } = C.generateUserKeys();
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
  const binding = { ...user, uekPub: uek.publicKey };
  const answer = {
    ...user,
    umkPub: b64(umk.publicKey),
    rotations: [],
    revocations: [],
    uekBinding: {
      object: { ...user, uekPub: b64(binding.uekPub) },
      signature: b64(C.signObject(C.uekBindingCodec, binding, umk.secretKey)),
    },
  };
  const { deviceId, dskPub } = await fixtureDevice(user);
  const cert = {
    ...user,
    deviceId,
    dskPub,
    securityLevel: 'software' as const,
    createdAt: 1,
  };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const device = { object: { ...cert, dskPub: b64(cert.dskPub) }, signature: b64(certSig) };
  const dir = mkdtempSync(join(tmpdir(), 'moneta-certs-'));
  async function lookup(devices: (typeof device)[], setup = false) {
    const handle = openNodeSqlite(join(dir, 'mirror.db'));
    try {
      await migrateMirror(handle);
      const trust = new SqliteTrustStore(handle);
      if (setup) await trust.pin('own', { ...ownUser, umkPub: C.generateUserKeys().umk.publicKey });
      const store = new SqliteCertificateStore(handle);
      const context = {
        ownUser,
        heldCerts: await store.read(),
        openEvidence: async () => undefined,
      };
      const result = await mergeDirectory(trust, context, user, { ...answer, devices });
      await store.save(result.certs);
      return result;
    } finally {
      handle.close();
    }
  }
  try {
    const first = await lookup([device], true);
    expect(first.certs).toEqual([{ cert, certSig, umkPub: umk.publicKey }]);
    expect(first.recipient).toEqual(binding);
    const omitted = await lookup([]);
    expect(omitted.warnings.map((w) => w.code)).toContain('W2');
    expect(omitted.recipient).toBeUndefined();
    expect(omitted.certs).toEqual(first.certs);
    expect((await lookup([device])).recipient).toEqual(binding);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
