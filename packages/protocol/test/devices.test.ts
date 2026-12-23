import { toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import type { z } from 'zod';
import * as S from '../src/index.js';

const b64 = (n: number) => toBase64url(new Uint8Array(n).fill(4));
const deviceId = '01938c2a-0000-7000-8000-0000000000d1';
const identity = { userId: 'u_abc234', serverName: 'moneta.example.com', deviceId };
const certificate = {
  object: { ...identity, dskPub: b64(65), securityLevel: 'software', createdAt: 1 },
  signature: b64(64),
};
const revocation = {
  object: { ...identity, reason: 'retired', revokedAt: 1, cutoffs: [] },
  signature: b64(64),
};
const device = { certificate, status: 'active', lastActiveAt: 0 };
const byId = (id: string) => S.ENDPOINTS.find((e) => e.id === id)!;
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

it('registers exactly the endpoints of § Devices', () => {
  expect(S.DEVICES_ENDPOINTS.map((e) => [e.id, e.method, e.path, e.role, e.auth])).toEqual([
    ['devices.list', 'GET', '/devices', 'generic', 'dpop'],
    ['devices.register', 'POST', '/devices', 'generic', 'dpop'],
    ['devices.deactivate', 'POST', '/devices/{deviceId}/deactivate', 'generic', 'dpop'],
    ['devices.revoke', 'POST', '/devices/{deviceId}/revoke', 'generic', 'dpop'],
  ]);
  for (const e of S.DEVICES_ENDPOINTS) expect(byId(e.id)).toBe(e);
  const list: S.Endpoint = byId('devices.list');
  expect(list.body ?? list.query).toBeUndefined();
});

it('parses a device with a closed certificate', () => {
  expect(S.Device.parse({ ...device, extra: 1 })).toEqual(device);
  for (const status of ['deactivated', 'revoked'])
    expect(ok(S.Device, { certificate, status })).toBe(true);
  for (const bad of [
    ...[{ certificate: undefined }, { certificate: certificate.object }, { status: undefined }],
    ...[{ status: 'other' }, { lastActiveAt: -1 }, { lastActiveAt: 1.5 }, { lastActiveAt: null }],
    { certificate: { ...certificate, extra: 1 } },
  ])
    expect(ok(S.Device, { ...device, ...bad }), JSON.stringify(bad)).toBe(false);
});

it('lists devices and answers every change with an open empty object', () => {
  const { response } = byId('devices.list');
  expect(response.parse({ devices: [device], extra: 1 })).toEqual({ devices: [device] });
  for (const bad of [{}, { devices: device }, { devices: [{ certificate }] }])
    expect(ok(response, bad)).toBe(false);
  for (const e of S.DEVICES_ENDPOINTS.slice(1)) {
    expect(e.response.parse({ extra: 1 })).toEqual({});
    expect(ok(e.response, null)).toBe(false);
  }
});

it.each([
  ['devices.register', { certificate }],
  ['devices.deactivate', { refusalId: 'r' }],
  ['devices.revoke', { revocation }],
])('takes the closed body of %s', (id, body) => {
  const schema = byId(id).body!;
  expect(schema.parse(body)).toEqual(body);
  expect(ok(schema, { ...body, extra: 1 })).toBe(false);
  const [key, value] = Object.entries(body)[0]!;
  const broken = typeof value === 'string' ? [''] : [{ ...(value as object), extra: 1 }];
  for (const bad of [undefined, null, 1, {}, ...broken])
    expect(ok(schema, { [key]: bad })).toBe(false);
});

it('takes a UUIDv7 device id in the path', () => {
  for (const id of ['devices.deactivate', 'devices.revoke']) {
    const params = byId(id).params!;
    expect(ok(params, { deviceId })).toBe(true);
    for (const bad of [{}, { deviceId: 'x' }, { deviceId: deviceId.replace('-7', '-4') }])
      expect(ok(params, bad)).toBe(false);
    expect(ok(params, { deviceId, extra: 1 })).toBe(false);
  }
});

it('keeps the details of the cap refusal, with active devices only', () => {
  const details = { refusalId: 'r', devices: [device] };
  const error = { code: 'device_limit_reached', message: 'm', retryable: false, details };
  expect(S.DeviceLimitError.parse({ error })).toEqual({ error });
  for (const bad of [
    ...[{ code: 'conflict' }, { retryable: true }, { message: undefined }, { details: undefined }],
    { details: { ...details, refusalId: '' } },
    { details: { ...details, devices: undefined } },
    { details: { ...details, devices: [{ ...device, status: 'revoked' }] } },
  ])
    expect(ok(S.DeviceLimitError, { error: { ...error, ...bad } }), JSON.stringify(bad)).toBe(
      false,
    );
});
