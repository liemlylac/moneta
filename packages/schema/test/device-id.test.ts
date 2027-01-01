import { expect, it } from 'vitest';
import { DeviceCert, DeviceRevocation, Envelope, RecordStub } from '../src/index.js';

const v7 = '01890a5d-ac96-774b-bcce-b302099a8057';
const v8 = v7.replace('-7', '-8');

it('accepts only canonical v7 and v8 device ids', () => {
  for (const field of [
    DeviceCert.shape.deviceId,
    DeviceRevocation.shape.deviceId,
    Envelope.shape.authorDeviceId,
    RecordStub.shape.authorDeviceId,
  ]) {
    for (const id of [v7, v8]) expect(field.parse(id)).toBe(id);
    for (const id of [v8.toUpperCase(), v8.replace('-8', '-4'), v8.replace('-b', '-c')])
      expect(field.safeParse(id).success).toBe(false);
  }
});

it('keeps record and space ids at v7', () => {
  for (const field of [
    Envelope.shape.recordId,
    Envelope.shape.spaceId,
    RecordStub.shape.recordId,
    RecordStub.shape.spaceId,
    DeviceRevocation.shape.cutoffs.element.shape.spaceId,
  ]) {
    expect(field.parse(v7)).toBe(v7);
    expect(field.safeParse(v8).success).toBe(false);
  }
});
