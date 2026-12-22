import { describe, expect, it } from 'vitest';
import { LinkedChatPayload, RECORD_KINDS, RecordPayload } from '../src/index.js';

const chatSpaceId = '01890a5d-ac96-774b-bcce-b302099a8057';
const linked = { kind: 'linked_chat', chatSpaceId };

describe('LinkedChatPayload', () => {
  it('parses a link unchanged, on its own and through RecordPayload', () => {
    expect(LinkedChatPayload.parse(linked)).toEqual(linked);
    expect(RecordPayload.parse(linked)).toEqual(linked);
    expect(RECORD_KINDS).toContain('linked_chat');
  });

  it.each([
    ['unknown key', { extra: 1 }],
    ['missing id', { chatSpaceId: undefined }],
    ['UUIDv4', { chatSpaceId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479' }],
    ['wrong variant', { chatSpaceId: '01890a5d-ac96-774b-ccce-b302099a8057' }],
    ['upper case', { chatSpaceId: chatSpaceId.toUpperCase() }],
    ['trailing text', { chatSpaceId: `${chatSpaceId}0` }],
    ['wrong kind', { kind: 'linked_wallet' }],
  ])('rejects %s', (_name, change) => {
    const value = { ...linked, ...change };
    expect(LinkedChatPayload.safeParse(value).success).toBe(false);
    expect(RecordPayload.safeParse(value).success).toBe(false);
  });
});
