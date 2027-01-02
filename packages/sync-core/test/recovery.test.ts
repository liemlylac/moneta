import * as C from '@moneta/crypto';
import { fromBase64url, toBase64url, uuidv7 } from '@moneta/schema';
import { expect, expectTypeOf, it, vi } from 'vitest';
import type { Session } from '@moneta/protocol';
import { createRecoveryClient, type RecoveryOptions } from '../src/client/recovery.js';
import type { HttpRequest } from '../src/client/request.js';

expectTypeOf<RecoveryOptions['session']>().toEqualTypeOf<Session>();

const owner = { userId: 'u_alice', serverName: 'example.com' };
const identity = C.generateUserKeys();
const words = C.generateRecoveryKey();
const binding = { ...owner, uekPub: identity.uek.publicKey };
const signedBinding = (object: C.UekBinding) => ({
  object: { ...object, uekPub: toBase64url(object.uekPub) },
  signature: toBase64url(C.signObject(C.uekBindingCodec, object, identity.umk.secretKey)),
});
const publicKeys = {
  status: 'published',
  umkPub: toBase64url(identity.umk.publicKey),
  rotations: [],
  uekBinding: signedBinding(binding),
};
const backupKey = C.deriveBackupKey(C.recoveryEntropy(words));
const blob = C.sealBackup(backupKey, identity, owner);
const b64 = (v: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(v)));
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fixture(
  answer: unknown = publicKeys,
  backup = blob,
  extra: Partial<RecoveryOptions> = {},
) {
  const keys = new C.MemoryKeyStore();
  const jkt = toBase64url(C.jwkThumbprint(await keys.generateSigningKey()));
  const saveEnrollment = vi.fn<RecoveryOptions['saveEnrollment']>().mockResolvedValue(undefined);
  const send = vi.fn(async (req: HttpRequest) =>
    reply(
      req.url.endsWith('/public')
        ? answer
        : req.url.endsWith('/backup')
          ? { backupBlob: toBase64url(backup) }
          : {},
    ),
  );
  const options = {
    ...owner,
    keys,
    apiBase: 'https://example.com',
    session: {
      userId: owner.userId,
      accessToken: `e30.${b64({ cnf: { jkt } })}.sig`,
      refreshToken: 'refresh',
      provisional: true,
      expiresIn: 600,
    },
    saveEnrollment,
    send,
    saveSession: async () => {},
    ...extra,
  };
  return { client: await createRecoveryClient(options), options, send, saveEnrollment };
}

it('requires both selected words before saving and publishing, and consumes the ceremony', async () => {
  const { client, send, saveEnrollment } = await fixture({ status: 'empty' });
  const ceremony = await client.begin({ cloudValuePresent: false, createApproved: true });
  const [a, b] = ceremony.indexes.map((i) => ceremony.words.split(' ')[i]);
  expect(new Set(ceremony.indexes).size).toBe(2);
  for (const answers of [[a, 'wrong'], ['wrong', b], [a], null])
    await expect(ceremony.confirm(answers)).rejects.toThrow();
  expect(saveEnrollment).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
  const result = await ceremony.confirm([a, b]);
  expect(result.entropy).toEqual(C.recoveryEntropy(ceremony.words));
  expect(saveEnrollment).toHaveBeenCalledTimes(1);
  const pending = saveEnrollment.mock.calls[0]![0];
  expect(pending.kind).toBe('initial');
  expect(JSON.parse(send.mock.calls[1]![0].body!)).toEqual(pending.body);
  expect(JSON.stringify(pending.body)).not.toContain(toBase64url(result.keys.umk.secretKey));
  expect(JSON.stringify(pending.body)).not.toContain(toBase64url(result.keys.uek.secretKey));
  await expect(ceremony.confirm([a, b])).rejects.toThrow('confirmation failed');
});

it.each([
  [true, true],
  [false, false],
])(
  'refuses to create keys with cloud=%s approval=%s',
  async (cloudValuePresent, createApproved) => {
    const { client, saveEnrollment } = await fixture({ status: 'empty' });
    await expect(client.begin({ cloudValuePresent, createApproved })).rejects.toThrow(
      'new identity refused',
    );
    expect(saveEnrollment).not.toHaveBeenCalled();
  },
);

it('refuses to replace published keys', async () => {
  const { client, saveEnrollment } = await fixture();
  await expect(client.begin({ cloudValuePresent: false, createApproved: true })).rejects.toThrow(
    'new identity refused',
  );
  expect(saveEnrollment).not.toHaveBeenCalled();
});

it.each([
  { ...publicKeys, umkPub: toBase64url(C.generateUserKeys().umk.publicKey) },
  {
    ...publicKeys,
    uekBinding: {
      ...publicKeys.uekBinding,
      object: {
        ...publicKeys.uekBinding.object,
        uekPub: toBase64url(C.generateUserKeys().uek.publicKey),
      },
    },
  },
  { ...publicKeys, uekBinding: signedBinding({ ...binding, userId: 'u_bob' }) },
  { ...publicKeys, uekBinding: signedBinding({ ...binding, serverName: 'other.example' }) },
  {
    ...publicKeys,
    uekBinding: { ...publicKeys.uekBinding, signature: toBase64url(new Uint8Array(64)) },
  },
  { status: 'empty' },
])('refuses mismatched public identity', async (answer) => {
  const { client, send, saveEnrollment } = await fixture(answer);
  await expect(client.restore(words)).rejects.toThrow(/account keys/);
  expect(saveEnrollment).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([
  C.sealBackup(backupKey, identity, { ...owner, userId: 'u_bob' }),
  C.sealBackup(backupKey, identity, { ...owner, serverName: 'other.example' }),
  Uint8Array.from(blob, (v, i) => (i === 112 ? v ^ 1 : v)),
])('refuses wrong owner or corrupt backup', async (backup) => {
  const { client, send, saveEnrollment } = await fixture(publicKeys, backup);
  await expect(client.restore(words)).rejects.toThrow('backup does not open');
  expect(saveEnrollment).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});

it('restores from entropy and retries a durable certificate unchanged', async () => {
  const { client, send, saveEnrollment, options } = await fixture();
  send
    .mockImplementationOnce(async () => reply({ backupBlob: toBase64url(blob) }))
    .mockImplementationOnce(async () => reply(publicKeys))
    .mockImplementationOnce(async () =>
      reply(
        {
          error: {
            code: 'device_limit_reached',
            message: '',
            retryable: false,
            details: { refusalId: 'r', devices: [] },
          },
        },
        409,
      ),
    );
  await expect(client.restore(C.recoveryEntropy(words))).rejects.toMatchObject({
    details: { code: 'device_limit_reached' },
  });
  const pending = saveEnrollment.mock.calls[0]![0];
  const retry = await createRecoveryClient(options);
  const result = await retry.resume(pending);
  expect(result.keys).toEqual(identity);
  expect(JSON.parse(send.mock.calls.at(-1)![0].body!)).toEqual(pending.body);
  expect(result.certificate.object.dskPub).toEqual(
    toBase64url(C.publicKeyFromJwk(await options.keys.publicKey())),
  );
  const invalid = structuredClone(pending);
  invalid.body.certificate.signature = toBase64url(new Uint8Array(64));
  await expect(retry.resume(invalid)).rejects.toThrow('stored certificate mismatch');
  expect(fromBase64url(result.certificate.signature)).toHaveLength(64);
});

it('requires the logged-in proof key and provisional session for fresh enrollment', async () => {
  const { options } = await fixture();
  const other = new C.MemoryKeyStore();
  await other.generateSigningKey();
  await expect(createRecoveryClient({ ...options, keys: other })).rejects.toMatchObject({
    failure: 'session_rejected',
  });
  const certified = await createRecoveryClient({
    ...options,
    session: { ...options.session, provisional: false },
  });
  await expect(certified.restore(words)).rejects.toThrow('provisional session required');
  await expect(certified.begin({ cloudValuePresent: false, createApproved: true })).rejects.toThrow(
    'provisional session required',
  );
});

it('rejects invalid recovery inputs and malformed backup without writing', async () => {
  const { client, send, saveEnrollment } = await fixture(publicKeys, new Uint8Array(113));
  for (const input of [null, new Uint8Array(15), 'not a mnemonic'])
    await expect(client.restore(input)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await expect(client.restore(words)).rejects.toMatchObject({ failure: 'invalid_response' });
  expect(saveEnrollment).not.toHaveBeenCalled();
});

it('saves before sending, repeats initial bytes after interruption and refuses another enrollment', async () => {
  const { client, send, saveEnrollment } = await fixture({ status: 'empty' });
  const ceremony = await client.begin({ cloudValuePresent: false, createApproved: true });
  const answers = ceremony.indexes.map((i) => ceremony.words.split(' ')[i]);
  saveEnrollment.mockRejectedValueOnce(new Error('disk'));
  await expect(ceremony.confirm(answers)).rejects.toThrow('disk');
  expect(send).toHaveBeenCalledTimes(1);
  const pending = saveEnrollment.mock.calls[0]![0];
  const competing = await client.begin({ cloudValuePresent: false, createApproved: true });
  await expect(
    competing.confirm(competing.indexes.map((i) => competing.words.split(' ')[i])),
  ).rejects.toThrow('already prepared');
  expect(saveEnrollment).toHaveBeenCalledTimes(1);
  const restored = await client.resume(pending);
  expect(restored.certificate).toEqual(pending.body.certificate);
  expect(JSON.parse(send.mock.calls.at(-1)![0].body!)).toEqual(pending.body);
});

it('validates stored enrollment and rejects certificates for another owner or key', async () => {
  const { client, send, saveEnrollment } = await fixture();
  await client.restore(words);
  const pending = saveEnrollment.mock.calls[0]![0];
  const original = pending.body.certificate;
  const { object } = original;
  for (const changed of [
    { ...object, userId: 'u_bob' },
    { ...object, serverName: 'other.example' },
    {
      ...object,
      dskPub: toBase64url(C.publicKeyFromJwk(await new C.MemoryKeyStore().generateSigningKey())),
    },
  ]) {
    const signature = C.signObject(
      C.deviceCertCodec,
      { ...changed, dskPub: fromBase64url(changed.dskPub)! },
      identity.umk.secretKey,
    );
    await expect(
      client.resume({
        ...pending,
        body: { certificate: { object: changed, signature: toBase64url(signature) } },
      }),
    ).rejects.toThrow('stored certificate mismatch');
  }
  await expect(client.resume({ ...pending, wrapped: 'invalid' })).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(3);
  expect(saveEnrollment).toHaveBeenCalledTimes(1);
});

it('allows only one concurrent enrollment to be saved', async () => {
  const { client, saveEnrollment } = await fixture();
  let release: () => void = () => {};
  let entered: () => void = () => {};
  const saving = new Promise<void>((resolve) => {
    entered = resolve;
  });
  saveEnrollment.mockImplementationOnce(async () => {
    entered();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const first = client.restore(words);
  await saving;
  try {
    await expect(client.resume(saveEnrollment.mock.calls[0]![0])).rejects.toThrow(
      'already prepared',
    );
  } finally {
    release();
    await first;
  }
  expect(saveEnrollment).toHaveBeenCalledTimes(1);
});

it('refuses a correctly signed pending enrollment with an unrelated ID before sending', async () => {
  const { client, options, send, saveEnrollment } = await fixture();
  await client.restore(words);
  const pending = saveEnrollment.mock.calls[0]![0];
  const object = { ...pending.body.certificate.object, deviceId: uuidv7() };
  const signature = toBase64url(
    C.signObject(
      C.deviceCertCodec,
      { ...object, dskPub: fromBase64url(object.dskPub)! },
      identity.umk.secretKey,
    ),
  );
  const restarted = await createRecoveryClient(options);
  send.mockClear();
  saveEnrollment.mockClear();
  await expect(
    restarted.resume({ ...pending, body: { certificate: { object, signature } } }),
  ).rejects.toThrow('stored certificate mismatch');
  expect(send).not.toHaveBeenCalled();
  expect(saveEnrollment).not.toHaveBeenCalled();
});
