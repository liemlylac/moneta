import { setTimeout as delay } from 'node:timers/promises';
import { InboxItem } from '@moneta/protocol';
import * as C from '@moneta/crypto';
import { fromBase64url, toBase64url, uuidv7 } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { offerDeviceLink, acceptDeviceLink } from '../src/client/device-link.js';
import type { HttpRequest } from '../src/client/request.js';
async function fixture() {
  const userId = 'u_alice';
  const owner = { userId, serverName: 'example.com' };
  const keys = C.generateUserKeys();
  const messages: InboxItem[] = [];
  const acks: string[] = [];
  const controller = new AbortController();
  const other = vi.fn(async (_item: { type: string }) => {});
  const state = { count: 1, step: 0, registered: false, change: () => {} };
  async function device(provisional: boolean) {
    const addressed = (m: (typeof messages)[number]) => Boolean(m.fromDeviceId) === provisional;
    const store = new C.MemoryKeyStore();
    const jwk = await store.generateSigningKey();
    const claims = { cnf: { jkt: toBase64url(C.jwkThumbprint(jwk)) } };
    const accessToken =
      'e30.' + toBase64url(new TextEncoder().encode(JSON.stringify(claims))) + '.sig';
    return {
      signal: controller.signal,
      onOther: other,
      wait: () => delay(1),
      keys: store,
      apiBase: 'https://example.com',
      serverName: owner.serverName,
      session: { userId, accessToken, refreshToken: 'r', expiresIn: 600, provisional },
      saveSession: async () => {},
      saveEnrollment: vi.fn(async () => {}),
      send: async ({ url, body = '{}', method }: HttpRequest) => {
        const input = JSON.parse(body);
        if (url.endsWith('/devices') && method === 'GET')
          return Response.json({
            devices: Array.from({ length: state.count }, () => ({ certificate, status: 'active' })),
          });
        if (url.endsWith('/inbox')) {
          const fromDeviceId = provisional ? undefined : object.deviceId;
          messages.push(InboxItem.parse({ ...input, fromDeviceId, messageId: uuidv7() }));
          state.step++;
          state.change();
          return Response.json({ messageId: messages[0]!.messageId });
        }
        if (url.endsWith('/list'))
          return Response.json({ messages: messages.filter(addressed).slice(0, 25) });
        if (url.endsWith('/ack')) {
          acks.push(...(input.messageIds as string[]));
          for (const m of [...messages])
            if (acks.includes(m.messageId)) messages.splice(messages.indexOf(m), 1);
        }
        if (url.endsWith('/devices')) state.registered = true;
        return Response.json({});
      },
    };
  }
  const original = await device(false);
  const dskPub = C.publicKeyFromJwk(await original.keys.publicKey());
  const securityLevel = 'software' as const;
  const object = {
    ...owner,
    deviceId: C.deriveDeviceId(owner, dskPub),
    securityLevel,
    createdAt: 1,
    dskPub,
  };
  const certificate = {
    object: { ...object, dskPub: toBase64url(object.dskPub) },
    signature: toBase64url(C.signObject(C.deviceCertCodec, object, keys.umk.secretKey)),
  };
  const wrapped = await original.keys.wrap(C.encodeUserSecrets(keys));
  const old = { ...original, certificate, wrapped };
  const fresh = await device(true);
  async function refuses(reason: string, approved = true) {
    const stop = new AbortController();
    const signal = stop.signal;
    const pair = new Promise<void>((resolve, reject) => {
      offerDeviceLink({ ...fresh, signal }, (qr) => {
        acceptDeviceLink({ ...old, signal }, qr, async () => approved).catch(reject);
      }).then(() => {
        resolve();
      }, reject);
    });
    await expect(
      pair.finally(() => {
        stop.abort();
      }),
    ).rejects.toThrow(reason);
    expect(fresh.saveEnrollment).not.toHaveBeenCalled();
    expect(state.registered).toBe(false);
  }
  return { old, fresh, refuses, messages, acks, state, controller, other, keys };
}
it('rejects wrong identity, role, canceled scan and reused device key', async () => {
  const { old, fresh, refuses, state } = await fixture();
  await refuses('link canceled', false);
  fresh.serverName = 'other.example';
  await refuses('link identity mismatch');
  fresh.serverName = old.serverName;
  fresh.session.userId = 'u_alicia';
  await refuses('link identity mismatch');
  fresh.session.userId = old.session.userId;
  fresh.session.provisional = false;
  await refuses('link identity mismatch');
  fresh.session.provisional = true;
  expect(state.step).toBe(0);
  fresh.keys = old.keys;
  fresh.session.accessToken = old.session.accessToken;
  await refuses('link device mismatch');
  expect(state.step).toBe(2);
});
it('requires a signed old certificate', async () => {
  const { old, refuses, state } = await fixture();
  old.certificate.object.deviceId = uuidv7();
  await refuses('invalid linking certificate');
  expect(state.step).toBe(0);
});
it.each([1, 2, 3])('acks corrupt ciphertext at step %i', async (step) => {
  const { messages, acks, state, refuses } = await fixture();
  state.change = () => {
    if (state.step !== step) return;
    messages[0]!.ciphertext = 'AQ';
    for (let i = 0; i < 25; i++)
      messages.unshift({ ...messages[0]!, type: 'sas', messageId: uuidv7(), ciphertext: 'AQ' });
  };
  await refuses('invalid link message');
  expect(acks).toHaveLength(step + 25);
});
it('rejects a duplicate authenticated reply and acks both ids', async () => {
  const { messages, acks, state, refuses } = await fixture();
  state.change = () => {
    if (state.step === 2) messages.push({ ...messages[0]!, messageId: uuidv7() });
  };
  await refuses('link replay');
  expect(new Set(acks).size).toBe(3);
});
it('rejects the first envelope replayed as the certificate', async () => {
  const { messages, acks, state, refuses } = await fixture();
  let first = '';
  state.change = () => {
    if (state.step === 1) first = messages[0]!.ciphertext;
    if (state.step === 3) messages[0]!.ciphertext = first;
  };
  await refuses('invalid link message');
  expect(acks).toHaveLength(3);
});
it.each([6, 5, 4])('checks cap twice from %i devices', async (count) => {
  const { state, refuses } = await fixture();
  state.count = count;
  state.change = () => {
    state.count = 5;
  };
  await refuses('device limit reached');
  expect(state.step).toBe(count === 4 ? 2 : 0);
});
it('leaves failed dispatch queued and continues to the reply', async () => {
  const { messages, acks, state, refuses, other } = await fixture();
  const id = uuidv7();
  other.mockRejectedValueOnce(new Error('busy'));
  state.change = () => {
    if (state.step === 2) {
      messages.unshift({ messageId: id, type: 'verify', ciphertext: 'AQ' });
      state.count = 5;
    }
  };
  await refuses('device limit reached');
  expect(other).toHaveBeenCalledWith(messages[0]);
  expect(acks).not.toContain(id);
  expect(acks).toHaveLength(2);
});
it('stops polling on abort and deadline', async () => {
  const { fresh, controller, state } = await fixture();
  const wait = vi.fn(async () => {
    controller.abort(new Error('stop'));
  });
  await expect(offerDeviceLink({ ...fresh, wait }, () => {})).rejects.toThrow('stop');
  expect(wait).toHaveBeenCalledOnce();
  const signal = new AbortController().signal;
  const stalled = { ...fresh, signal, timeoutMs: 20, wait: () => new Promise<void>(() => {}) };
  await expect(offerDeviceLink(stalled, () => {})).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(state.step).toBe(0);
});

it('refuses a correctly signed old certificate with an unrelated device ID', async () => {
  const { old, refuses, state, keys } = await fixture();
  const object = { ...old.certificate.object, deviceId: uuidv7() };
  old.certificate = {
    object,
    signature: toBase64url(
      C.signObject(
        C.deviceCertCodec,
        { ...object, dskPub: fromBase64url(object.dskPub)! },
        keys.umk.secretKey,
      ),
    ),
  };
  await refuses('invalid linking certificate');
  expect(state.step).toBe(0);
  expect(state.registered).toBe(false);
});
