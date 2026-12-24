import { DeviceCert, Envelope, Role, UserId } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

const { spaceId } = Envelope.shape;

export const SpaceListing = z.object({
  spaceId,
  kind: z.enum(['personal', 'ledger', 'chat']),
  parentSpaceId: spaceId.optional(),
  homeServer: DeviceCert.shape.serverName,
  headSeq: z.int().min(0),
});
export type SpaceListing = z.infer<typeof SpaceListing>;

const get = { method: 'GET', role: 'generic', auth: 'dpop' } as const;

export const SPACES_ENDPOINTS = [
  defineEndpoint({
    ...get,
    id: 'spaces.list',
    path: '/spaces',
    response: z.object({ spaces: z.array(SpaceListing) }),
  }),
  defineEndpoint({
    ...get,
    id: 'spaces.members',
    path: '/spaces/{spaceId}/members',
    params: z.strictObject({ spaceId }),
    response: z.object({ members: z.array(z.object({ userId: UserId, role: Role })) }),
  }),
];
