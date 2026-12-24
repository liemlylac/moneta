import { expect, it } from 'vitest';
import { deviceId } from '../../src/storage/keys.js';
import {
  registerInPartition,
  replaceCertificates,
  same,
} from '../../src/storage/memory/devices.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';
import type { UserPartition } from '../../src/storage/memory/users.js';
import { keyUploadSuite } from './conformance/key-upload.js';
import { account, bytes } from './conformance/users.js';

keyUploadSuite((hooks) => createMemoryStorage(hooks));

const id = deviceId('00000000-0000-7000-8000-000000000001');
const device = () => ({
  deviceId: id,
  publicKey: bytes(1, 65),
  certificate: bytes(2, 200),
  jkt: bytes(3),
});
it('compares bytes and refuses without changing the partition', () => {
  expect(same(bytes(1), Buffer.from(bytes(1)))).toBe(true);
  expect(same(bytes(1), bytes(2)) || same(undefined, bytes(1))).toBe(false);
  const rows: UserPartition = {
    user: { ...account(), version: 1 },
    devices: new Map(),
    families: new Map(),
  };
  const register = (cap: number, check = () => {}) =>
    registerInPartition(rows, device(), cap, undefined, check);
  const refuse = () => {
    throw new Error('refused');
  };
  expect(() => register(5, refuse)).toThrow('refused');
  expect(() => register(0)).toThrow(RangeError);
  expect(rows.devices.size).toBe(0);
  expect(register(1)).toEqual({ status: 'registered' });
  const one = { deviceId: id, certificate: bytes(8, 200) };
  for (const list of [[], [one, one]]) {
    expect(() => {
      replaceCertificates(rows, list);
    }).toThrow('conflict');
  }
  expect(rows.devices.get(id)).toStrictEqual(device());
  replaceCertificates(rows, [one]);
  one.certificate.fill(0);
  expect(rows.devices.get(id)?.certificate).toStrictEqual(bytes(8, 200));
});
