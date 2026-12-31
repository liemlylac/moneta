import * as C from '@moneta/crypto';
import { toBase64url } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { createEscrowFixture } from '../src/client/escrow.js';

async function device() {
  const keys = new C.MemoryKeyStore();
  const jkt = toBase64url(C.jwkThumbprint(await keys.generateSigningKey()));
  const payload = toBase64url(new TextEncoder().encode(JSON.stringify({ cnf: { jkt } })));
  return {
    keys,
    apiBase: 'https://escrow.invalid',
    serverName: 'escrow.invalid',
    session: {
      userId: 'u_fixture',
      provisional: true,
      accessToken: `e30.${payload}.sig`,
      refreshToken: 'r',
      expiresIn: 600,
    },
    saveSession: vi.fn(async () => {}),
    saveEnrollment: vi.fn(async () => {}),
    send: vi.fn(
      async () =>
        new Response('{"status":"empty"}', { headers: { 'content-type': 'application/json' } }),
    ),
  };
}

it.each(['owner', 'server', 'origin', 'store'])(
  'rejects foreign %s before persistence',
  async (field) => {
    const options = await device();
    if (field === 'owner') options.session.userId = 'u_real';
    if (field === 'server') options.serverName = 'example.org';
    if (field === 'origin') options.apiBase = 'https://example.org';
    const keys = field === 'store' ? (Object.create(null) as C.DeviceKeyStore) : options.keys;
    await expect(createEscrowFixture()({ ...options, keys })).rejects.toThrow(
      'test account required',
    );
    expect(options.saveSession).not.toHaveBeenCalled();
    expect(options.saveEnrollment).not.toHaveBeenCalled();
    expect(options.send).not.toHaveBeenCalled();
  },
);

it('requires cloud state, distinct passwords and confirmed words before upload', async () => {
  const options = await device();
  const client = await createEscrowFixture()(options);
  await expect(client.restore('password')).rejects.toThrow('escrow unavailable');
  await expect(client.begin('', true)).rejects.toThrow('small');
  expect(options.send).not.toHaveBeenCalled();
  const ceremony = await client.begin('password', true);
  const answers = ceremony.indexes.map((i) => ceremony.words.split(' ')[i]);
  await expect(ceremony.confirm(answers, 'password')).rejects.toThrow('must differ');
  await expect(ceremony.confirm(['', ''], 'different')).rejects.toThrow('confirmation failed');
  expect(options.send).toHaveBeenCalledTimes(1);
  expect(options.saveEnrollment).not.toHaveBeenCalled();
});
