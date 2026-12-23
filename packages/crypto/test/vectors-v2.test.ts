import { hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex as hex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { buildVectorsV2, SPACE, type VectorsV2 } from '../scripts/vectors-v2.js';
import { fromBase64url } from '../src/dpop.js';
import { lp, text, uint } from '../src/encoding.js';
import * as I from '../src/identity.js';
import * as R from '../src/records.js';
import { deviceRevocationCodec, umkRotationCodec } from '../src/revocation.js';

const path = new URL('./vectors-v2.json', import.meta.url);
const frozen = JSON.parse(readFileSync(path, 'utf-8')) as VectorsV2;
const label = (l: string) => hex(lp(text(l)));
const qrHead = (uri: string) =>
  hex(fromBase64url(uri.split('/').at(-1) ?? '')?.slice(0, 2) ?? new Uint8Array());

// SHA-256 of JSON.stringify of every entry as it is on develop before P1b-42.
const EARLIER_ENTRIES = {
  _: 'd169a79b336b91c2bb4cae37f5b0fc2c4278aacbfa44bfe3f2e7c977e42da02e',
  inputs: '1e97fd08167b3ec7dfb35158ea61a90c7a954f5a2312b6d9f0941113356f1cc3',
  random: 'b2cffc7eb6a6b1f88c389c24437afc20046a2d302867605fb937d34e9c1c11b3',
  lp: '822f302f139d67b9f0ad06cf18b1fdbc7e520eac658de981c61f65bdfd796b3d',
  fields: 'b40d24e19076d922c90a63ef279b50ba36dd71569e8be18b04bc1a3d618282ae',
  pad: '083c861a4fd8d9dae3ba4eb31f47e30002549a9de51d4e1c06f511e328aea10c',
  hkdf: '34dcb8184ab1cca8448afcee49deec12a967b25bff64b4b53000a462ccb3d638',
  users: '780125c597f05c8ee009a6fe937d74a1ddd220cff11a735df02c37f807504c5c',
  handleClaim: 'f51e78a240817379f7f49872ac1fd019a19f40255d4c77a2aaac17cf9ed66983',
  deviceRevocation: '192cf449e7c4cd1f476c65497beaf47e3cf9fa83b433f9d59c9b041fd36e7cb2',
  umkRotation: 'cafcef9b7f00991082d1a2f635bc2ea76dad688a9f421bb3cb23b41bea37ad70',
  crossSign: 'f1b059d9c64f9f083d62a74096cf24688330fdac24afa1a9fe1ecd41bbb1c669',
  hpke: 'e2f64b1627f93af4be3e8c4537bfedc9f34b919c429dd5770ce70363caa53266',
  keyShare: '3ae3464a22466f20ce9b6d41e4cf922e5b2a23bac40b3fa6d8ca9478df9cc5b3',
  backup: 'c943acf6e26766ec855e3923bce8bfb6aa456a1e43de164b0e68bd9c8be1c9ff',
  escrow: 'df6c7ae4c5d34e7c2b7c8986fd3bdb0fd98c3d7391b4cbf3ea0c2b8fd10757c0',
  pickle: '7f358479ea40b6ca62bfcf70f09758a379d7369db3e83bc525de4a672ab78040',
  sas: '9ce57aafee41512e478ed7d9b2a2a360d5e484a82cbbb1966196bb794f221087',
  verifyQr: 'c38c16892a49632762493e38cdceb34332d2efa4f01c422a7f3160ed9686c1fc',
  deviceLink: '132e08d5722f396e2c647196e4da6f828150dee4ea66604fdab8540ad802ac70',
  dpop: '00730f0562fc0a837b0fe7c650b8811f08a982175845ff561e934c2463b9177d',
  sso: '7f1f501b2475d2627bd28e79710f9ff3d410815b76b00d87117235983e57aa83',
  file: '5ce9278b3f7412d2045737b808a3e13fc4aae4e5aea30c126f637e49693d204b',
  fileKeyWrap: 'ac35ba05df26ba9983d00fed8d01a97a82385d2d78690ee29d2958d09ae5ea8d',
  records: '8d4ef67a158cd5857a9f91db368ae68d9c8fe9f63aa593d625e80efa8e8e57ed',
  ephemeral: 'f8bc92eab82d87d435d73c57df4f33ed2857d6e0736c91e136a7fe923d19274f',
};

function unpack(line: string): R.RecordEnvelope {
  const [spaceId = '', recordId = '', epoch, schemaVersion, authorDeviceId = '', ...rest] =
    line.split(' ');
  const [version, devSeq, format, prevHash = '', nonce = '', ciphertext = '', sig = ''] = rest;
  const n = Number;
  return {
    ...{ spaceId, recordId, epoch: n(epoch), schemaVersion: n(schemaVersion), authorDeviceId },
    ...{
      version: n(version),
      devSeq: n(devSeq),
      format: n(format),
      prevHash: hexToBytes(prevHash),
    },
    ...{ nonce: hexToBytes(nonce), ciphertext: hexToBytes(ciphertext), signature: hexToBytes(sig) },
  };
}

// INVARIANT #8: a failure here is a breaking change for stored user data. Stop and report it;
// never regenerate the file to make the test pass.
describe('vectors-v2.json (immutable)', () => {
  it('the v2 code regenerates every byte from the injected keys and nonces', async () => {
    expect(await buildVectorsV2()).toEqual(frozen);
  });

  it('keeps every earlier entry at its value', () => {
    const entries: Record<string, unknown> = frozen;
    const now = Object.keys(EARLIER_ENTRIES).map((name) => [
      name,
      hex(sha256(text(JSON.stringify(entries[name])))),
    ]);
    expect(Object.fromEntries(now)).toEqual(EARLIER_ENTRIES);
  });

  it('sealed_pepper recomputes with independent primitives and names version 0x02', () => {
    const { sessionKey, key, aad, sealed } = frozen.sealedPepper;
    const [ikm, blob] = [hexToBytes(String(sessionKey)), hexToBytes(String(sealed))];
    const info = 'moneta:escrow-pepper:v2';
    const derived = new Uint8Array(hkdfSync('sha256', ikm, new Uint8Array(0), info, 32));
    const { userId } = frozen.users.alice;
    const bound = lp(text(info), text(String(userId)), text('moneta.example'));
    expect([ikm.length, hex(derived), hex(bound)]).toEqual([64, key, aad]);
    expect([blob.length, blob[0]]).toEqual([73, 0x02]);
    const aead = xchacha20poly1305(derived, blob.subarray(1, 25), bound);
    expect(hex(aead.decrypt(blob.subarray(25)))).toBe(frozen.escrow.pepper);
  });

  it('keeps its inputs as data the spec rules apply to', () => {
    expect(hex(lp(...frozen.lp.in.map((f) => hexToBytes(f))))).toBe(frozen.lp.out);
    const { password } = frozen.escrow;
    expect(password.normalize('NFKC')).not.toBe(password);
  });

  it('every encrypted or signed format names its version', () => {
    for (const blob of [frozen.backup.blob, frozen.escrow.blob, frozen.pickle.blob])
      expect(String(blob).slice(0, 2)).toBe('02');
    expect(frozen.escrow.v).toBe(2);
    const codecs = [I.deviceCertCodec, I.uekBindingCodec, I.handleClaimCodec, I.crossSignCodec];
    const labels = [...codecs, deviceRevocationCodec, umkRotationCodec].map((c) => c.label);
    const purposes = ['device-cert', 'uek', 'handle', 'cross-sign', 'device-revoke', 'umk-rotate'];
    expect(labels).toEqual(purposes.map((p) => `moneta:${p}:v2`));
    const { keyShare, deviceLink, verifyQr, dpop } = frozen;
    expect(String(keyShare.info).startsWith(label('moneta:key-share:v2'))).toBe(true);
    expect(String(deviceLink.linkKey.info).startsWith(label('moneta:device-link:v2'))).toBe(true);
    for (const m of deviceLink.messages)
      expect(String(m.aad).startsWith(label('moneta:device-link-msg:v2'))).toBe(true);
    expect([qrHead(deviceLink.qr), qrHead(String(verifyQr.uri))]).toEqual(['0201', '0202']);
    const header = fromBase64url(dpop.proof.split('.')[0] ?? '') ?? new Uint8Array();
    expect(JSON.parse(new TextDecoder().decode(header))).toMatchObject({ typ: 'dpop+jwt' });
    expect(String(frozen.hpke.info).startsWith(label('moneta:space-key:v2'))).toBe(true);
    expect(String(frozen.file.aad).startsWith(label('moneta:file-key:v2'))).toBe(true);
    const records = [...frozen.records.keyring, ...frozen.records.data].map(unpack);
    expect(records.map((r) => r.format)).toEqual([...records.slice(0, -3).map(() => 1), 1, 2, 1]);
    for (const r of records) {
      const signed = R.recordSigningInput(r.format, R.recordAad(r), r.nonce, r.ciphertext);
      expect(hex(signed).startsWith(hex(lp(text('moneta:record:v2'), uint(r.format))))).toBe(true);
    }
  });

  it('freezes the keyring fixture and record cases the spec lists', () => {
    const { replay, data, inners, reads, v1 } = frozen.records;
    expect(replay.chain).toEqual([0, 1, 2, 3, 4, 5]);
    expect(replay.roles).toEqual(['u_alice admin', 'u_bob member']);
    expect(replay.skippedRecords).toHaveLength(2);
    expect(replay.warnings).toEqual([]);
    expect(reads).toEqual(['verified', 'newer_format', 'verified']);
    const [first, second] = data.map(unpack);
    expect(first?.spaceId).toBe(SPACE);
    expect(hex(second?.prevHash ?? new Uint8Array())).toBe(v1.recordHash);
    const head = (JSON.parse(inners[0] ?? '{}') as R.RecordInner).keyringHead;
    const epoch5 = R.chainLinkOf(unpack(frozen.records.keyring.at(-1) ?? ''));
    expect(head).toEqual(R.keyringHeadOf(epoch5));
  });
});
