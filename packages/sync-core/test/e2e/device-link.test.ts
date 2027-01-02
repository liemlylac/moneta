import { mergeDirectory } from '../../src/sync/directory.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { setTimeout as delay } from 'node:timers/promises';
import * as C from '@moneta/crypto';
import { AUTH_ENDPOINTS, KEYS_ENDPOINTS } from '@moneta/protocol';
import { toBase64url, uuidv7 } from '@moneta/schema';
import { it, expect } from 'vitest';
import { createRecoveryClient, type RecoveryOptions } from '../../src/client/recovery.js';
import { createRequestClient, type HttpRequest } from '../../src/client/request.js';
import { offerDeviceLink, acceptDeviceLink } from '../../src/client/device-link.js';

it('links two logged-in software stores through scoped opaque mailboxes', async () => {
  const initial = KEYS_ENDPOINTS.find((e) => e.id === 'keys.firstUpload')!;
  const login = AUTH_ENDPOINTS.find((e) => e.id === 'auth.loginFinish')!;
  let published: ReturnType<typeof initial.body.parse> | undefined;
  const queue = new Map<string, unknown[]>();
  const ids: string[] = [];
  const acked: string[] = [];
  const userId = 'u_alice';
  let offer = '';
  async function device() {
    const keys = new C.MemoryKeyStore();
    const cnf = { jkt: toBase64url(C.jwkThumbprint(await keys.generateSigningKey())) };
    const token = toBase64url(new TextEncoder().encode(JSON.stringify({ cnf })));
    const accessToken = 'e30.' + token + '.sig';
    const saved: Parameters<RecoveryOptions['saveEnrollment']>[0][] = [];
    async function send({ url, method, body = '{}' }: HttpRequest) {
      const input = JSON.parse(body);
      const reply = (value: unknown) => Response.json(value);
      if (url.endsWith('/finish'))
        return reply({ userId, accessToken, refreshToken: 'r', provisional: true, expiresIn: 600 });
      if (url.endsWith('/public'))
        return reply(
          published ? { ...published, status: 'published', rotations: [] } : { status: 'empty' },
        );
      if (url.endsWith('/initial')) published = initial.body.parse(input);
      if (url.endsWith('/devices')) {
        if (method === 'GET')
          return reply({ devices: [{ certificate: published!.certificate, status: 'active' }] });
        expect(input).toEqual(saved[0]!.body);
        expect(input.certificate.object.dskPub).toBe(
          toBase64url(C.publicKeyFromJwk(await keys.publicKey())),
        );
      }
      if (url.endsWith('/inbox')) {
        const messageId = uuidv7();
        const bad = uuidv7();
        ids.push(bad, messageId);
        const address = ids.length === 4 ? published!.certificate.object.deviceId : offer;
        expect(input.to).toEqual(
          ids.length === 4 ? { userId, deviceId: address } : { ephPubNew: address },
        );
        queue.set(address, [
          { messageId: bad },
          {
            ...input,
            messageId,
            fromDeviceId: input.to.ephPubNew ? published!.certificate.object.deviceId : undefined,
          },
        ]);
        return reply({ messageId });
      }
      const address: string = input.ephPubNew ?? published?.certificate.object.deviceId;
      if (url.endsWith('/list')) {
        if (input.ephPubNew) expect(address).toBe(offer);
        return reply({ messages: queue.get(address) ?? [] });
      }
      if (url.endsWith('/ack')) {
        expect(queue.delete(address)).toBe(true);
        acked.push(...(input.messageIds as string[]));
      }
      return reply({});
    }
    const apiBase = 'https://example.com',
      serverName = 'example.com';
    const saveSession = async () => {};
    const saveEnrollment = async (p: (typeof saved)[number]) => {
      saved.push(p);
    };
    const options = { apiBase, serverName, keys, send, saveSession, saveEnrollment };
    const session = await createRequestClient(options).call(login, {
      body: { flowId: 'f', loginFinish: toBase64url(new Uint8Array(64)) },
    });
    return { ...options, session, saved };
  }
  const old = await device();
  const recovery = await createRecoveryClient(old);
  const challenge = await recovery.begin({ cloudValuePresent: false, createApproved: true });
  const original = await challenge.confirm(
    challenge.indexes.map((i) => challenge.words.split(' ')[i]),
  );
  old.session.provisional = false;
  const fresh = await device();
  const signal = new AbortController().signal;
  const controls = { signal, wait: () => delay(1), onOther: async () => {} };
  const certificate = original.certificate,
    wrapped = old.saved[0]!.wrapped;
  const sender = { ...old, ...controls, certificate, wrapped };
  let sending: Promise<void> | undefined;
  const result = await offerDeviceLink({ ...fresh, ...controls }, (qr) => {
    offer = toBase64url(C.decodeLinkQr(qr).ephPubNew);
    sending = acceptDeviceLink(sender, qr, async () => true);
  });
  await sending;
  const owner = { userId, serverName: old.serverName };
  const trust = new MemoryTrustStore();
  await trust.pin('own', { ...owner, umkPub: original.keys.umk.publicKey });
  const admitted = await mergeDirectory(
    trust,
    { ownUser: owner, heldCerts: [], openEvidence: async () => undefined },
    owner,
    {
      ...owner,
      ...published,
      devices: [original.certificate, result.certificate],
      rotations: [],
      revocations: [],
    },
  );
  expect(admitted.rejected).toEqual([]);
  expect(admitted.certs.map((c) => c.cert.deviceId)).toEqual([
    original.certificate.object.deviceId,
    result.certificate.object.deviceId,
  ]);
  expect(result.certificate.object.dskPub).not.toBe(original.certificate.object.dskPub);
  expect(C.decodeUserSecrets(await fresh.keys.unwrap(fresh.saved[0]!.wrapped))).toEqual(
    original.keys,
  );
  expect(acked).toEqual(ids);
  expect(acked).toHaveLength(6);
});
