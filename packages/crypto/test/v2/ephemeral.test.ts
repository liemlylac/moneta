import { readFileSync } from 'node:fs';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToHex as hex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { SPACE, type VectorsV2 } from '../../scripts/vectors-v2.js';
import { lp, pad, text, uint } from '../../src/v2/encoding.js';
import {
  EphemeralError,
  ephemeralAad,
  openEphemeral,
  sealEphemeral,
  type EphemeralContext,
  type SealedEphemeral,
} from '../../src/v2/index.js';

const ctx: EphemeralContext = {
  spaceId: '01890a5d-ac96-774b-bcce-b302099a8057',
  epoch: 3,
  fromDeviceId: '01890a5d-ac96-774b-bcce-b302099a8059',
};
const key = randomBytes(32);
const event = text('{"kind":"typing","until":1796083206000}');

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof EphemeralError) return error.code;
    throw error;
  }
  return undefined;
}

const decrypt = (k: Uint8Array, aad: Uint8Array, { nonce, ciphertext }: SealedEphemeral) =>
  xchacha20poly1305(k, nonce, aad).decrypt(ciphertext);
const opens = (sealed: SealedEphemeral) => code(() => openEphemeral(key, ctx, sealed));

function sealRaw(aad: Uint8Array, plaintext: Uint8Array): SealedEphemeral {
  const nonce = randomBytes(24);
  return { nonce, ciphertext: xchacha20poly1305(key, nonce, aad).encrypt(plaintext) };
}

describe('ephemeralAad', () => {
  it('is lp("moneta:ephemeral:v2", space_id, uint(epoch), from_device_id)', () => {
    expect(ephemeralAad(ctx)).toEqual(
      lp(text('moneta:ephemeral:v2'), text(ctx.spaceId), uint(ctx.epoch), text(ctx.fromDeviceId)),
    );
  });

  it('rejects malformed ids and epochs', () => {
    expect(code(() => ephemeralAad({ ...ctx, spaceId: 'not-a-uuid' }))).toBe('malformed');
    const upper = ctx.fromDeviceId.toUpperCase();
    expect(code(() => ephemeralAad({ ...ctx, fromDeviceId: upper }))).toBe('malformed');
    expect(code(() => ephemeralAad({ ...ctx, epoch: -1 }))).toBe('malformed');
    expect(code(() => ephemeralAad({ ...ctx, epoch: 1.5 }))).toBe('malformed');
  });
});

describe('sealEphemeral / openEphemeral', () => {
  it('round-trips and seals pad(plaintext, 256) under the AAD', () => {
    const sealed = sealEphemeral(key, ctx, event);
    expect(sealed.nonce).toHaveLength(24);
    expect(sealed.ciphertext).toHaveLength(256 + 16);
    expect(decrypt(key, ephemeralAad(ctx), sealed)).toEqual(pad(event, 256));
    expect(openEphemeral(key, ctx, sealed)).toEqual(event);
    expect(sealEphemeral(key, ctx, event).nonce).not.toEqual(sealed.nonce);
    const long = new Uint8Array(256).fill(0x61);
    const sealedLong = sealEphemeral(key, ctx, long);
    expect(sealedLong.ciphertext).toHaveLength(512 + 16);
    expect(openEphemeral(key, ctx, sealedLong)).toEqual(long);
  });

  it('fails on a server restamp, another space, epoch or key', () => {
    const sealed = sealEphemeral(key, ctx, event);
    const restamp = { ...ctx, fromDeviceId: '01890a5d-ac96-774b-bcce-b302099a805a' };
    expect(code(() => openEphemeral(key, restamp, sealed))).toBe('bad_ciphertext');
    const space = { ...ctx, spaceId: '01890a5d-ac96-774b-bcce-b302099a8058' };
    expect(code(() => openEphemeral(key, space, sealed))).toBe('bad_ciphertext');
    expect(code(() => openEphemeral(key, { ...ctx, epoch: 4 }, sealed))).toBe('bad_ciphertext');
    expect(code(() => openEphemeral(randomBytes(32), ctx, sealed))).toBe('bad_ciphertext');
  });

  it('fails on another label', () => {
    const fields = [text(ctx.spaceId), uint(ctx.epoch), text(ctx.fromDeviceId)];
    for (const other of ['moneta:ephemeral:v3', 'moneta:file-key:v2']) {
      const sealed = sealRaw(lp(text(other), ...fields), pad(event, 256));
      expect(opens(sealed)).toBe('bad_ciphertext');
    }
  });

  it('fails on a tampered or truncated ciphertext', () => {
    const sealed = sealEphemeral(key, ctx, event);
    const flipped = sealed.ciphertext.slice();
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(opens({ ...sealed, ciphertext: flipped })).toBe('bad_ciphertext');
    const short = { ...sealed, ciphertext: sealed.ciphertext.slice(0, 15) };
    expect(code(() => openEphemeral(key, ctx, short))).toBe('bad_ciphertext');
  });

  it('fails on bad padding inside a valid AEAD', () => {
    const aad = ephemeralAad(ctx);
    const unpadded = new Uint8Array(256).fill(0x61);
    const noMarker = new Uint8Array(256);
    const notBlock = pad(event, 256).slice(0, 255);
    for (const plaintext of [event, unpadded, noMarker, notBlock])
      expect(opens(sealRaw(aad, plaintext))).toBe('bad_padding');
  });

  it('rejects a malformed key, nonce or context', () => {
    const sealed = sealEphemeral(key, ctx, event);
    expect(code(() => sealEphemeral(key.slice(0, 31), ctx, event))).toBe('malformed');
    expect(code(() => sealEphemeral(key, { ...ctx, epoch: -1 }, event))).toBe('malformed');
    expect(code(() => openEphemeral(key.slice(0, 31), ctx, sealed))).toBe('malformed');
    const nonce = sealed.nonce.slice(0, 12);
    expect(opens({ ...sealed, nonce })).toBe('malformed');
    const bad = { ...ctx, spaceId: 'x' };
    expect(code(() => openEphemeral(key, bad, sealed))).toBe('malformed');
  });
});

describe('vectors-v2.json ephemeral entry', () => {
  const path = new URL('../vectors-v2.json', import.meta.url);
  const { ephemeral: v } = JSON.parse(readFileSync(path, 'utf-8')) as VectorsV2;
  const frozenCtx = { spaceId: SPACE, epoch: v.epoch, fromDeviceId: v.fromDeviceId };

  it('freezes the AAD with the moneta:ephemeral:v2 label', () => {
    expect(v.aad.startsWith(hex(lp(text('moneta:ephemeral:v2'))))).toBe(true);
    expect(hex(ephemeralAad(frozenCtx))).toBe(v.aad);
  });

  it('opens both seals, under EK and HK, to the frozen padded plaintext', () => {
    expect(v.seals.map((s) => s.key)).toEqual(['ek', 'hk']);
    for (const s of v.seals) {
      const k = hexToBytes(s.key === 'ek' ? v.ek : v.hk);
      const sealed = { nonce: hexToBytes(s.nonce), ciphertext: hexToBytes(s.ciphertext) };
      const padded = hexToBytes(s.padded);
      expect(padded.length % 256).toBe(0);
      expect(padded).toEqual(pad(hexToBytes(s.plain), 256));
      expect(sealed.ciphertext).toHaveLength(padded.length + 16);
      expect(hex(decrypt(k, hexToBytes(v.aad), sealed))).toBe(s.padded);
      expect(hex(openEphemeral(k, frozenCtx, sealed))).toBe(s.plain);
    }
  });
});
