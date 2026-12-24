import * as schema from '@moneta/schema';
import { z } from 'zod';
import { canonicalHost } from '../config/sections/server.js';

const space = schema.DeviceCert.shape.deviceId.brand<'SpaceId'>();
const device = schema.DeviceCert.shape.deviceId.brand<'DeviceId'>();
const object = schema.Attachment.shape.id.brand<'ObjectId'>();
const user = schema.UserId.refine((value) =>
  /^u_[a-z2-7]{25}[aeimquy4]$/.test(value),
).brand<'UserId'>();
const server = schema.DeviceCert.shape.serverName
  .refine((value) => canonicalHost(value) === value)
  .brand<'ServerName'>();
const handle = schema.HandleClaim.shape.username.brand<'Username'>();
const email = z.string().length(43).pipe(schema.base64urlBytes(32)).brand<'EmailHash'>();

export type SpaceId = z.infer<typeof space>;
export type DeviceId = z.infer<typeof device>;
export type ObjectId = z.infer<typeof object>;
export type UserId = z.infer<typeof user>;
export type ServerName = z.infer<typeof server>;
export type Username = z.infer<typeof handle>;
export type EmailHash = z.infer<typeof email>;

export const spaceId = (value: unknown): SpaceId => space.parse(value);
export const deviceId = (value: unknown): DeviceId => device.parse(value);
export const objectId = (value: unknown): ObjectId => object.parse(value);
export const userId = (value: unknown): UserId => user.parse(value);
export const serverName = (value: unknown): ServerName => server.parse(value);
export const username = (value: unknown): Username => handle.parse(value);
export const emailHash = (value: unknown): EmailHash => email.parse(value);
