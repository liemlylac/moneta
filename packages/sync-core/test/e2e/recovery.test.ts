import { mergeDirectory } from '../../src/sync/directory.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import * as C from '@moneta/crypto';
import { AUTH_ENDPOINTS, DEVICES_ENDPOINTS, KEYS_ENDPOINTS } from '@moneta/protocol';
import { fromBase64url, toBase64url, uuidv7, type SignedDeviceCert } from '@moneta/schema';
import { expect, it } from 'vitest';
import { createRecoveryClient, type RecoveryOptions } from '../../src/client/recovery.js';
import { createRequestClient, type HttpRequest } from '../../src/client/request.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';

const owner = { userId: 'u_alice', serverName: 'example.com' };
const initial = KEYS_ENDPOINTS.find((e) => e.id === 'keys.firstUpload')!;
const register = DEVICES_ENDPOINTS.find((e) => e.id === 'devices.register')!;
const login = AUTH_ENDPOINTS.find((e) => e.id === 'auth.loginFinish')!;
const b64 = (v: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(v)));
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

it('enrolls, logs in on a blank device, restores and refuses a sixth device', async () => {
  const devices: SignedDeviceCert[] = [];
  let published: ReturnType<typeof initial.body.parse> | undefined;
  const sent: string[] = [];
  async function device() {
    const keys = new C.MemoryKeyStore();
    const jwk = await keys.generateSigningKey();
    const token = `e30.${b64({ cnf: { jkt: toBase64url(C.jwkThumbprint(jwk)) } })}.sig`;
    const saved: Parameters<RecoveryOptions['saveEnrollment']>[0][] = [];
    const send = async ({ url, headers, body = '{}' }: HttpRequest) => {
      const [head, claims, sig] = headers.dpop!.split('.') as [string, string, string];
      expect(
        C.verifyEs256(
          C.publicKeyFromJwk(jwk),
          new TextEncoder().encode(`${head}.${claims}`),
          fromBase64url(sig)!,
        ),
      ).toBe(true);
      if (url.endsWith('/auth/login/finish'))
        return reply({
          userId: owner.userId,
          accessToken: token,
          refreshToken: 'refresh',
          provisional: true,
          expiresIn: 600,
        });
      expect(headers.authorization).toBe(`DPoP ${token}`);
      if (url.endsWith('/public'))
        return reply(
          published
            ? {
                status: 'published',
                umkPub: published.umkPub,
                uekBinding: published.uekBinding,
                rotations: [],
              }
            : { status: 'empty' },
        );
      if (url.endsWith('/backup')) return reply({ backupBlob: published!.backupBlob });
      sent.push(body);
      expect(saved.at(-1)?.body).toEqual(JSON.parse(body));
      if (url.endsWith('/initial')) published = initial.body.parse(JSON.parse(body));
      const certificate = register.body.parse({
        certificate: JSON.parse(body).certificate,
      }).certificate;
      const cert = { ...certificate.object, dskPub: fromBase64url(certificate.object.dskPub)! };
      expect(cert.dskPub).toEqual(C.publicKeyFromJwk(jwk));
      expect(
        C.verifyObject(
          C.deviceCertCodec,
          cert,
          fromBase64url(certificate.signature)!,
          fromBase64url(published!.umkPub)!,
        ).ok,
      ).toBe(true);
      if (devices.length === 5)
        return reply(
          {
            error: {
              code: 'device_limit_reached',
              message: '',
              retryable: false,
              details: {
                refusalId: 'r',
                devices: devices.map((certificate) => ({ certificate, status: 'active' })),
              },
            },
          },
          409,
        );
      devices.push(certificate);
      return reply({});
    };
    const options = {
      keys,
      apiBase: 'https://example.com',
      send,
      saveSession: async () => {},
      serverName: owner.serverName,
      saveEnrollment: async (p: Parameters<RecoveryOptions['saveEnrollment']>[0]) => {
        saved.push(p);
      },
    };
    const session = await createRequestClient(options).call(login, {
      body: { flowId: 'f', loginFinish: toBase64url(new Uint8Array(64)) },
    });
    return {
      keys,
      recovery: await createRecoveryClient({ ...options, session }),
      local: new MemoryLocalStore(),
    };
  }
  const original = await device();
  const ceremony = await original.recovery.begin({
    cloudValuePresent: false,
    createApproved: true,
  });
  const first = await ceremony.confirm(ceremony.indexes.map((i) => ceremony.words.split(' ')[i]));
  const blank = await device();
  const second = await blank.recovery.restore(ceremony.words);
  const trust = new MemoryTrustStore();
  await trust.pin('own', { ...owner, umkPub: first.keys.umk.publicKey });
  const admitted = await mergeDirectory(
    trust,
    { ownUser: owner, heldCerts: [], openEvidence: async () => undefined },
    owner,
    {
      ...owner,
      ...published,
      devices,
      rotations: [],
      revocations: [],
    },
  );
  expect(admitted.rejected).toEqual([]);
  expect(admitted.certs.map((c) => c.cert.deviceId)).toEqual(devices.map((c) => c.object.deviceId));
  expect(second.keys).toEqual(first.keys);
  expect(second.certificate.object.deviceId).not.toBe(first.certificate.object.deviceId);
  expect(second.certificate.object.dskPub).not.toBe(first.certificate.object.dskPub);
  const spaceId = uuidv7();
  await original.local.transact(spaceId, (d) => {
    d.counters.set(first.certificate.object.deviceId, { devSeq: 42, prevHash: new Uint8Array(32) });
  });
  expect((await blank.local.read(spaceId)).counters.size).toBe(0);
  for (let i = 0; i < 3; i++) await (await device()).recovery.restore(ceremony.words);
  await expect((await device()).recovery.restore(ceremony.words)).rejects.toMatchObject({
    details: { code: 'device_limit_reached' },
  });
  expect(devices).toHaveLength(5);
  for (const body of sent)
    for (const secret of [
      ceremony.words,
      toBase64url(first.entropy),
      toBase64url(first.keys.umk.secretKey),
      toBase64url(first.keys.uek.secretKey),
    ])
      expect(body).not.toContain(secret);
});
