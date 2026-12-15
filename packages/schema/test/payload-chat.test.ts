import { describe, expect, it } from 'vitest';
import { ContactPayload, MESSAGE_BODY_MAX_LENGTH, MessagePayload } from '../src/index.js';

const recordId = '01890a5d-ac96-774b-bcce-b302099a8057';
const umkPub = 'A'.repeat(43);
const sentAt = 1_765_800_000_000;

describe('MessagePayload', () => {
  it('accepts a minimal message and defaults attachments to []', () => {
    expect(MessagePayload.parse({ kind: 'message', body: 'hello', sentAt })).toEqual({
      kind: 'message',
      sentAt,
      body: 'hello',
      attachments: [],
    });
  });

  it('accepts every optional field', () => {
    const full = {
      kind: 'message',
      sentAt,
      body: 'see this',
      replyTo: recordId,
      mentions: [{ userId: 'u_abc234', serverName: 'example.com' }],
      attachments: [{ id: recordId, wrappedFileKey: 'k', nonce: 'n', mimeType: 'image/png' }],
      txRef: recordId,
    };
    expect(MessagePayload.parse(full)).toEqual(full);
  });

  it('accepts an attachment-only message', () => {
    const msg = {
      kind: 'message',
      sentAt,
      body: '',
      attachments: [{ id: recordId, wrappedFileKey: 'k', nonce: 'n', mimeType: 'image/png' }],
    };
    expect(MessagePayload.parse(msg).body).toBe('');
  });

  it('rejects a message with neither body nor attachment', () => {
    expect(() => MessagePayload.parse({ kind: 'message', body: '' })).toThrow();
  });

  it('rejects ids that are not UUIDs', () => {
    expect(() => MessagePayload.parse({ kind: 'message', body: 'x', replyTo: 'nope' })).toThrow();
    expect(() => MessagePayload.parse({ kind: 'message', body: 'x', txRef: '123' })).toThrow();
  });

  it('rejects a malformed mention', () => {
    expect(() =>
      MessagePayload.parse({
        kind: 'message',
        sentAt,
        body: 'x',
        mentions: [{ userId: 'bob', serverName: 'example.com' }],
      }),
    ).toThrow();
  });

  it('rejects a body over the limit', () => {
    expect(() =>
      MessagePayload.parse({ kind: 'message', body: 'a'.repeat(MESSAGE_BODY_MAX_LENGTH + 1) }),
    ).toThrow();
  });

  it('rejects unknown keys, at the top level and in attachments', () => {
    expect(() => MessagePayload.parse({ kind: 'message', body: 'x', senderName: 'bob' })).toThrow();
    expect(() =>
      MessagePayload.parse({
        kind: 'message',
        sentAt,
        body: 'x',
        attachments: [
          { id: recordId, wrappedFileKey: 'k', nonce: 'n', mimeType: 'image/png', url: 'http://x' },
        ],
      }),
    ).toThrow();
  });

  it('rejects the wrong kind', () => {
    expect(() => MessagePayload.parse({ kind: 'transaction', body: 'x' })).toThrow();
  });
});

describe('MessagePayload.sentAt', () => {
  it.each([undefined, 1.5, -1, 2 ** 53])('rejects %s', (value) => {
    expect(MessagePayload.safeParse({ kind: 'message', body: 'hi', sentAt: value }).success).toBe(
      false,
    );
  });
});

describe('ContactPayload', () => {
  const contact = {
    kind: 'contact',
    userId: 'u_abc234',
    serverName: 'example.com',
    umkPub,
    verified: false,
    pinnedAt: 1_765_000_000_000,
  };

  it('accepts a valid contact', () => {
    expect(ContactPayload.parse(contact)).toEqual(contact);
    expect(
      ContactPayload.parse({ ...contact, serverName: 'moneta.example.com:8448', verified: true }),
    ).toBeTruthy();
  });

  it('rejects a user id that is not u_<base32>', () => {
    for (const userId of ['abc234', 'u_ABC', 'u_abc1', 'u_']) {
      expect(() => ContactPayload.parse({ ...contact, userId }), userId).toThrow();
    }
  });

  it('rejects an uppercase or malformed server name', () => {
    for (const serverName of ['Example.com', 'example.com/x', '', 'example.com:']) {
      expect(() => ContactPayload.parse({ ...contact, serverName }), serverName).toThrow();
    }
  });

  it('rejects a UMK that is not 32 bytes of unpadded base64url', () => {
    expect(() => ContactPayload.parse({ ...contact, umkPub: 'A'.repeat(42) })).toThrow();
    expect(() => ContactPayload.parse({ ...contact, umkPub: `${'A'.repeat(42)}=` })).toThrow();
    expect(() => ContactPayload.parse({ ...contact, umkPub: `${'A'.repeat(42)}+` })).toThrow();
  });

  it('rejects a non-integer or negative pinnedAt', () => {
    expect(() => ContactPayload.parse({ ...contact, pinnedAt: 1.5 })).toThrow();
    expect(() => ContactPayload.parse({ ...contact, pinnedAt: -1 })).toThrow();
  });

  it('rejects unknown keys and missing fields', () => {
    expect(() => ContactPayload.parse({ ...contact, username: 'bob' })).toThrow();
    const { verified: _verified, ...missing } = contact;
    expect(() => ContactPayload.parse(missing)).toThrow();
  });
});
