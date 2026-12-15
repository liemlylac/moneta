import { describe, expect, it } from 'vitest';
import {
  crossSignCodec,
  generateUserKeys,
  verifyObject,
  type UserKeys,
} from '../../../src/v2/identity.js';
import {
  deriveSas,
  generateSasKeyPair,
  sasCommitment,
  sasDigits,
  sasEmoji,
  crossSignVerified,
  type SasParticipant,
} from '../../../src/v2/sas.js';

const TX = '01890a5d-ac96-774b-bcce-b302099a8057';

interface Party {
  keys: UserKeys;
  me: SasParticipant;
}

function party(userId: string, serverName: string): Party {
  const keys = generateUserKeys();
  return { keys, me: { userId, serverName, umkPub: keys.umk.publicKey } };
}

describe('e2e: SAS verification between user A on server A and user B on server B', () => {
  const userA = party('u_alice2', 'a.example');
  const userB = party('u_bob777', 'b.example');

  it('both see the same emoji and digits, then A cross-signs B', () => {
    // 1. A → B: transaction_id, commitment
    const ekA = generateSasKeyPair();
    const msg1 = { transactionId: TX, commitment: sasCommitment(TX, ekA.publicKey) };
    // 2. B → A: epk_B
    const ekB = generateSasKeyPair();
    const msg2 = { epkB: ekB.publicKey };
    // 3. A → B: epk_A; B checks the commitment inside deriveSas
    const msg3 = { epkA: ekA.publicKey };

    // Each side knows the other's UMK from its pin, not from the exchange.
    const shared = { transactionId: TX, a: userA.me, b: userB.me };
    const sasOnA = deriveSas({ ...shared, ownSecret: ekA.secretKey, epkA: ekA.publicKey, ...msg2 });
    const sasOnB = deriveSas({
      ...shared,
      ownSecret: ekB.secretKey,
      epkB: ekB.publicKey,
      ...msg3,
      commitment: msg1.commitment,
    });

    expect(sasEmoji(sasOnA)).toHaveLength(7);
    expect(sasEmoji(sasOnA)).toEqual(sasEmoji(sasOnB));
    expect(sasDigits(sasOnA)).toEqual(sasDigits(sasOnB));

    const { crossSign, signature } = crossSignVerified(userB.me, userA.keys.umk.secretKey);
    expect(verifyObject(crossSignCodec, crossSign, signature, userA.keys.umk.publicKey)).toEqual({
      ok: true,
    });
    expect(crossSign.umkPub).toEqual(userB.keys.umk.publicKey);
  });

  it('a man in the middle with its own ephemeral keys and UMK gets a mismatching SAS', () => {
    const mallory = generateUserKeys();
    const ekA = generateSasKeyPair();
    const ekB = generateSasKeyPair();
    const ekMtoA = generateSasKeyPair();
    const ekMtoB = generateSasKeyPair();

    // A talks to "B" (really M); A uses B's pinned UMK.
    const sasOnA = deriveSas({
      transactionId: TX,
      ownSecret: ekA.secretKey,
      epkA: ekA.publicKey,
      epkB: ekMtoA.publicKey,
      a: userA.me,
      b: userB.me,
    });
    // M relays a fresh commitment of its own to B and presents its own UMK as user A's.
    const sasOnB = deriveSas({
      transactionId: TX,
      ownSecret: ekB.secretKey,
      epkA: ekMtoB.publicKey,
      epkB: ekB.publicKey,
      a: { ...userA.me, umkPub: mallory.umk.publicKey },
      b: userB.me,
      commitment: sasCommitment(TX, ekMtoB.publicKey),
    });

    expect(sasEmoji(sasOnA)).not.toEqual(sasEmoji(sasOnB));
    expect(sasDigits(sasOnA)).not.toEqual(sasDigits(sasOnB));
  });

  it('M cannot swap in its key after seeing epk_B: the commitment fails on B', () => {
    const ekA = generateSasKeyPair();
    const ekB = generateSasKeyPair();
    const ekM = generateSasKeyPair();
    expect(() =>
      deriveSas({
        transactionId: TX,
        ownSecret: ekB.secretKey,
        epkA: ekM.publicKey,
        epkB: ekB.publicKey,
        a: userA.me,
        b: userB.me,
        commitment: sasCommitment(TX, ekA.publicKey),
      }),
    ).toThrow('commitment mismatch');
  });
});
