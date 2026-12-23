import { toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import { z } from 'zod';
import * as S from '../src/index.js';

const b64 = (n: number, fill = 2) => toBase64url(new Uint8Array(n).fill(fill));
const uuid = '01938c2a-0000-7000-8000-0000000000d1';
const userId = 'u_abc234';
const identity = { userId, serverName: 'moneta.example.com' };
const signed = <T>(object: T) => ({ object, signature: b64(64) });
const certificate = signed({
  ...{ ...identity, deviceId: uuid, dskPub: b64(65, 4) },
  ...{ securityLevel: 'software', createdAt: 1 },
});
const uekBinding = signed({ ...identity, uekPub: b64(32) });
const revocation = signed({
  ...{ ...identity, deviceId: uuid, reason: 'compromised' },
  ...{ revokedAt: 1, cutoffs: [] },
});
const rotation = {
  object: { ...identity, oldUmkPub: b64(32), newUmkPub: b64(32, 3), newUekPub: b64(32) },
  signatures: { old: b64(64), new: b64(64) },
};
const handleClaim = signed({ ...identity, username: 'liem', issuedAt: 1 });
const umkPub = b64(32);
const backupBlob = b64(113);
const published = { umkPub, uekBinding, rotations: [rotation] };
const directory = {
  ...{ ...identity, ...published, handleClaim },
  ...{ devices: [certificate], revocations: [revocation] },
};
const ciphertext = b64(1);
const item = { messageId: uuid, type: 'link', fromDeviceId: uuid, ciphertext };

const endpoint = (id: string): S.Endpoint => S.ENDPOINTS.find((e) => e.id === id)!;
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

it('registers exactly the endpoints of § Keys', () => {
  expect(
    S.KEYS_ENDPOINTS.map((e: S.Endpoint) => {
      const fields = (['params', 'query', 'body'] as const).filter((key) => e[key]);
      return `${e.id} ${e.method} ${e.path} ${fields.join()}`;
    }),
  ).toEqual([
    'keys.firstUpload PUT /keys/self/initial body',
    'keys.ownPublic GET /keys/self/public ',
    'keys.directory GET /keys/directory/{userId} params',
    'keys.getBackup GET /keys/self/backup ',
    'keys.putBackup PUT /keys/self/backup body',
    'keys.publishRevocation PUT /keys/self/revocations/{deviceId} params,body',
    'keys.publishRotation POST /keys/self/rotations body',
    'keys.inboxSend POST /keys/inbox body',
    'keys.inboxList POST /keys/inbox/list body',
    'keys.inboxAck POST /keys/inbox/ack body',
    'keys.escrowRegisterStart POST /keys/escrow/register/start body',
    'keys.escrowRegisterFinish POST /keys/escrow/register/finish body',
    'keys.escrowPairs GET /keys/escrow/pairs ',
    'keys.escrowCheckStart POST /keys/escrow/check/start body',
    'keys.escrowCheckFinish POST /keys/escrow/check/finish body',
    'keys.escrowConfirm POST /keys/escrow/confirm body',
    'keys.escrowDelete DELETE /keys/escrow ',
  ]);
  for (const e of S.KEYS_ENDPOINTS) {
    expect(endpoint(e.id)).toBe(e);
    expect([e.role, e.auth]).toEqual(['keys', 'dpop']);
  }
});

const pairId = uuid;
const flowId = 'f';
it.each<[string, Record<string, unknown>, Record<string, unknown[]>]>([
  [
    'firstUpload',
    { umkPub, uekBinding, backupBlob, certificate },
    {
      umkPub: [b64(31), b64(33)],
      backupBlob: [b64(112), b64(114), b64(113, 1)],
      uekBinding: [uekBinding.object, { ...uekBinding, extra: 1 }],
      certificate: [certificate.object, signed({ ...certificate.object, extra: 1 })],
    },
  ],
  ['putBackup', { umkPub, backupBlob }, { umkPub: [b64(33)], backupBlob: [b64(112)] }],
  [
    'publishRevocation',
    { revocation },
    { revocation: [revocation.object, signed({ ...revocation.object, reason: 'other' })] },
  ],
  [
    'publishRotation',
    { rotation, uekBinding, devices: [certificate], backupBlob, handleClaim },
    {
      rotation: [signed(rotation.object), { ...rotation, signatures: { old: b64(64) } }],
      devices: [certificate, [certificate.object]],
      handleClaim: [null, handleClaim.object],
    },
  ],
  [
    'inboxSend',
    { to: { userId, deviceId: uuid }, type: 'sas', ciphertext },
    {
      to: [{}, { userId }, { userId, deviceId: uuid, ephPubNew: umkPub }, { ephPubNew: b64(31) }],
      type: ['other'],
      ciphertext: ['', 'a='],
    },
  ],
  [
    'escrowRegisterStart',
    { registrationRequest: b64(32), keepPairId: pairId },
    { registrationRequest: [b64(31), b64(33)], keepPairId: ['x', null] },
  ],
  [
    'escrowRegisterFinish',
    { flowId, registrationRecord: b64(192) },
    { flowId: [''], registrationRecord: [b64(191), b64(193)] },
  ],
  [
    'escrowCheckStart',
    { pairId, loginRequest: b64(96) },
    { pairId: ['x', uuid.toUpperCase()], loginRequest: [b64(95), b64(97)] },
  ],
  [
    'escrowCheckFinish',
    { flowId, loginFinish: b64(64) },
    { flowId: [''], loginFinish: [b64(63), b64(65)] },
  ],
  ['escrowConfirm', { pairId, flowId }, { pairId: ['x'], flowId: [''] }],
])('takes the closed body of keys.%s', (id, body, broken) => {
  const schema = endpoint(`keys.${id}`).body!;
  expect(schema.parse(body)).toEqual(body);
  expect(ok(schema, { ...body, extra: 1 })).toBe(false);
  for (const [key, values] of Object.entries(broken))
    for (const bad of values)
      expect(ok(schema, { ...body, [key]: bad }), `${key} ${JSON.stringify(bad)}`).toBe(false);
  for (const key of Object.keys(body).filter((k) => k !== 'handleClaim' && k !== 'keepPairId'))
    expect(ok(schema, { ...body, [key]: undefined }), key).toBe(false);
});

it('takes the optional fields and both inbox addresses', () => {
  const send = endpoint('keys.inboxSend').body!;
  expect(ok(send, { to: { ephPubNew: umkPub }, type: 'verify', ciphertext })).toBe(true);
  expect(ok(endpoint('keys.escrowRegisterStart').body!, { registrationRequest: b64(32) })).toBe(
    true,
  );
});

it('takes a closed mailbox selection and 1 to 25 distinct ids in the body', () => {
  const list = endpoint('keys.inboxList').body!;
  const ack = endpoint('keys.inboxAck').body!;
  const ids = Array.from({ length: 26 }, (_, i) => uuid.slice(0, -2) + String(10 + i));
  for (const mailbox of [{}, { ephPubNew: umkPub }]) {
    expect(list.parse(mailbox)).toEqual(mailbox);
    expect(ok(ack, { ...mailbox, messageIds: ids.slice(0, 1) })).toBe(true);
  }
  expect(ok(ack, { messageIds: ids.slice(0, 25) })).toBe(true);
  for (const bad of [ids, [], [uuid, uuid], ['x'], undefined])
    expect(ok(ack, { messageIds: bad })).toBe(false);
  for (const bad of [{ ephPubNew: b64(33) }, { ephPubNew: null }, { extra: 1 }]) {
    expect(ok(list, bad)).toBe(false);
    expect(ok(ack, { ...bad, messageIds: [uuid] })).toBe(false);
  }
});

it('takes closed path parameters', () => {
  const user = endpoint('keys.directory').params!;
  const device = endpoint('keys.publishRevocation').params!;
  expect(ok(user, { userId })).toBe(true);
  expect(ok(device, { deviceId: uuid })).toBe(true);
  for (const bad of [{}, { userId: 'x' }, { userId, extra: 1 }]) expect(ok(user, bad)).toBe(false);
  for (const bad of [{}, { deviceId: uuid.replace('-7', '-4') }, { deviceId: uuid, extra: 1 }])
    expect(ok(device, bad)).toBe(false);
});

it('parses a directory and rejects unsigned or wrongly shaped signed objects', () => {
  expect(S.Directory.parse({ ...directory, extra: 1 })).toEqual(directory);
  expect(ok(S.Directory, { ...directory, handleClaim: undefined })).toBe(true);
  const bad = {
    userId: [undefined, 'x'],
    serverName: ['Moneta.example.com'],
    umkPub: [b64(31), b64(33)],
    uekBinding: [uekBinding.object],
    devices: [undefined, [certificate.object], [{ ...certificate, extra: 1 }]],
    revocations: [undefined, [revocation.object], [signed({ ...revocation.object, extra: 1 })]],
    rotations: [undefined, [rotation.object], [signed(rotation.object)]],
    handleClaim: [handleClaim.object],
  };
  for (const [key, values] of Object.entries(bad))
    for (const value of values)
      expect(ok(S.Directory, { ...directory, [key]: value }), key).toBe(false);
});

it('tells empty own keys from published ones', () => {
  const own = { status: 'published', ...published };
  expect(S.OwnPublicKeys.parse({ ...own, devices: [] })).toEqual(own);
  expect(S.OwnPublicKeys.parse({ status: 'empty', umkPub })).toEqual({ status: 'empty' });
  for (const bad of [{}, { status: 'published' }, { ...own, rotations: [rotation.object] }])
    expect(ok(S.OwnPublicKeys, bad)).toBe(false);
});

it.each<[string, Record<string, unknown>, Record<string, unknown>[]]>([
  ['getBackup', { backupBlob }, [{ backupBlob: b64(114) }]],
  ['inboxSend', { messageId: uuid }, [{ messageId: 'x' }]],
  [
    'escrowRegisterStart',
    { flowId, registrationResponse: b64(64) },
    [{ flowId: '' }, { registrationResponse: b64(63) }, { registrationResponse: b64(65) }],
  ],
  ['escrowRegisterFinish', { pairId }, [{ pairId: 'x' }]],
  [
    'escrowPairs',
    { activePairId: pairId, pendingPairIds: [uuid, uuid, uuid] },
    [{ activePairId: null }, { pendingPairIds: [uuid, uuid, uuid, uuid] }, { pendingPairIds: 1 }],
  ],
  [
    'escrowCheckStart',
    { flowId, loginResponse: b64(320) },
    [{ loginResponse: b64(319) }, { loginResponse: b64(321) }],
  ],
  [
    'escrowCheckFinish',
    { sealedPepper: b64(73), status: 'pending' },
    [{ sealedPepper: b64(72) }, { sealedPepper: b64(74) }, { sealedPepper: b64(73, 1) }],
  ],
])('strips unknown fields of the keys.%s answer', (id, answer, broken) => {
  const { response } = endpoint(`keys.${id}`);
  expect(response.parse({ ...answer, extra: 1 })).toEqual(answer);
  for (const bad of broken) expect(ok(response, { ...answer, ...bad })).toBe(false);
});

it('answers changes with an open empty object', () => {
  const changes = ['firstUpload', 'putBackup', 'publishRevocation', 'publishRotation'];
  for (const id of [...changes, 'inboxAck', 'escrowConfirm', 'escrowDelete']) {
    const { response } = endpoint(`keys.${id}`);
    expect(response.parse({ extra: 1 })).toEqual({});
    expect(ok(response, null)).toBe(false);
  }
});

it('reads an inbox page entry by entry', () => {
  expect(endpoint('keys.inboxList').response).toBe(S.InboxPage);
  expect(ok(S.InboxPage, { messages: Array(S.MAX_INBOX_PAGE).fill(item) })).toBe(true);
  expect(ok(S.InboxPage, { messages: Array(26).fill(item) })).toBe(false);
  expect(ok(S.InboxPage, {})).toBe(false);
  expect(S.parseInboxItem({ ...item, extra: 1 })).toEqual({ ok: true, item });
  expect(ok(S.InboxItem, { ...item, fromDeviceId: undefined })).toBe(true);
  for (const bad of [{ type: 'other' }, { ciphertext: '' }, { fromDeviceId: null }])
    expect(S.parseInboxItem({ ...item, ...bad })).toEqual({
      ok: false,
      reason: 'malformed',
      messageId: uuid,
    });
  for (const bad of [null, {}, { ...item, messageId: 'x' }])
    expect(S.parseInboxItem(bad)).toEqual({ ok: false, reason: 'malformed' });
});

it('has no field for a password, a recovery key or a pepper in clear', () => {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    if ('properties' in node) for (const key of Object.keys(node.properties!)) names.add(key);
    Object.values(node).forEach(walk);
  };
  const schemas = [
    ...S.KEYS_ENDPOINTS.flatMap((e: S.Endpoint) => [e.params, e.body, e.response]),
    ...[S.Directory, S.OwnPublicKeys, S.InboxAddress, S.InboxItem, S.InboxPage],
  ];
  for (const schema of schemas) if (schema) walk(z.toJSONSchema(schema, { io: 'input' }));
  expect(names).toContain('sealedPepper');
  expect(
    [...names].filter((n) => /password|passphrase|recovery|secret|private|^pepper|key$/i.test(n)),
  ).toEqual([]);
});
