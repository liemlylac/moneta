import { readFileSync } from 'node:fs';
import { bytesToHex as hex, hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { buildVectorsV2, SPACE, type VectorsV2 } from '../../scripts/vectors-v2.js';
import { fromBase64url } from '../../src/v2/dpop.js';
import { lp, text, uint } from '../../src/v2/encoding.js';
import * as I from '../../src/v2/identity.js';
import * as R from '../../src/v2/records.js';
import { deviceRevocationCodec, umkRotationCodec } from '../../src/v2/revocation.js';

const path = new URL('../vectors-v2.json', import.meta.url);
const frozen = JSON.parse(readFileSync(path, 'utf-8')) as VectorsV2;
const label = (l: string) => hex(lp(text(l)));
const qrHead = (uri: string) =>
  hex(fromBase64url(uri.split('/').at(-1) ?? '')?.slice(0, 2) ?? new Uint8Array());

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
