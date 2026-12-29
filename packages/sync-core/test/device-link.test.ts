import * as C from '@moneta/crypto';
import { toBase64url, uuidv7 } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { linkDevices } from '../src/client/device-link.js';
import type { HttpRequest } from '../src/client/request.js';

async function fixture() {
  const userId = 'u_alice';
  const owner = { userId, serverName: 'example.com' };
  const keys = C.generateUserKeys();
  const messages: { messageId: string; ciphertext: string; type: string }[] = [];
  const acks: string[] = [];
  const state = { count: 1, step: 0, registered: false, change: () => {} };
  async function device(provisional: boolean) {
    const store = new C.MemoryKeyStore();
    const jwk = await store.generateSigningKey();
    const claims = { cnf: { jkt: toBase64url(C.jwkThumbprint(jwk)) } };
    const accessToken =
      'e30.' + toBase64url(new TextEncoder().encode(JSON.stringify(claims))) + '.sig';
    return {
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
          messages.push({ ciphertext: input.ciphertext, type: input.type, messageId: uuidv7() });
          state.step++;
          state.change();
          return Response.json({ messageId: messages[0]!.messageId });
        }
        if (url.endsWith('/list')) return Response.json({ messages: messages.splice(0, 25) });
        if (url.endsWith('/ack')) acks.push(...(input.messageIds as string[]));
        if (url.endsWith('/devices')) state.registered = true;
        return Response.json({});
      },
    };
  }
  const original = await device(false);
  const dskPub = C.publicKeyFromJwk(await original.keys.publicKey());
  const object = {
    ...owner,
    deviceId: uuidv7(),
    securityLevel: 'software' as const,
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
    await expect(linkDevices(old, fresh, async () => approved)).rejects.toThrow(reason);
    expect(fresh.saveEnrollment).not.toHaveBeenCalled();
    expect(state.registered).toBe(false);
  }
  return { old, fresh, refuses, messages, acks, state };
}

it('rejects a swapped server, owner, session role, key or canceled scan before relay', async () => {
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
  fresh.keys = old.keys;
  await refuses('link device mismatch');
  expect(state.step).toBe(0);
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
      messages.unshift({ type: 'sas', messageId: uuidv7(), ciphertext: 'AQ' });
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

it.each([6, 5, 4])(
  'checks cap before transfer and signing from %i active devices',
  async (count) => {
    const { state, refuses } = await fixture();
    state.count = count;
    state.change = () => {
      state.count = 5;
    };
    await refuses('device limit reached');
    expect(state.step).toBe(count === 4 ? 2 : 0);
  },
);
