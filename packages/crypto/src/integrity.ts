import { text } from './encoding.js';
import {
  keyringHeadOf,
  MAX_VERSION,
  RecordError,
  recordHash,
  type ChainLink,
  type KeyringHead,
  type RecordInner,
} from './records.js';

// crypto-spec § Integrity against a withholding server. Every entry is a record or stub whose
// signature chain the caller has already verified; `inner` is absent for stubs and records no
// held key opens ("hidden from me"), which still count for accounting.
export interface HeldEntry {
  link: ChainLink;
  stub: boolean;
  inner?: Pick<RecordInner, 'seen' | 'keyringHead'>;
}

export type DevSeqMap = Readonly<Record<string, number>>;

export interface DevSeqGap {
  deviceId: string;
  from: number;
  to: number;
}

export type VersionRef = Pick<KeyringHead, 'recordId' | 'version'>;
export type StubRef = VersionRef & { authorDeviceId: string; devSeq: number };

export interface SpaceIntegrity {
  complete: boolean;
  missing: DevSeqGap[];
  inflated: VersionRef[];
  equivocating: string[];
  missingKeyringHeads: KeyringHead[];
  stubsOnTop: StubRef[];
  badgedStubs: StubRef[];
  newestEpoch: number;
}

export interface CheckpointFloors {
  authorDeviceId: string;
  floors: DevSeqMap;
}

export const CHECKPOINT_INTERVAL_MS = 86_400_000;

const isCount = (n: number) => Number.isSafeInteger(n) && n >= 1;

function assertCounts(map: DevSeqMap): void {
  if (!Object.values(map).every(isCount)) throw new RecordError('malformed');
}

const maxOf = (values: Iterable<number>) => {
  let max = 0;
  for (const v of values) if (v > max) max = v;
  return max;
};

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function byDevice(entries: readonly HeldEntry[]): Map<string, Map<number, ChainLink[]>> {
  const devices = new Map<string, Map<number, ChainLink[]>>();
  for (const { link } of entries) {
    const seqs = devices.get(link.authorDeviceId) ?? new Map<number, ChainLink[]>();
    devices.set(link.authorDeviceId, seqs);
    const links = seqs.get(link.devSeq) ?? [];
    seqs.set(link.devSeq, links);
    links.push(link);
  }
  return devices;
}

// Rule 7: the highest floor among valid checkpoints; a malformed one is skipped (INVARIANT #27),
// and so is one device's floor that passes an active author's stub on top.
export function purgeFloors(
  checkpoints: readonly CheckpointFloors[],
  isActiveMemberDevice: (deviceId: string) => boolean,
  onTop: readonly StubRef[] = [],
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const { authorDeviceId, floors } of checkpoints) {
    if (!isActiveMemberDevice(authorDeviceId) || !Object.values(floors).every(isCount)) continue;
    for (const [deviceId, floor] of Object.entries(floors))
      if (!onTop.some((s) => s.authorDeviceId === deviceId && floor >= s.devSeq))
        result[deviceId] = Math.max(result[deviceId] ?? 0, floor);
  }
  return result;
}

// Rule 3: a device is equivocating if it has two different records at one dev_seq, or a link
// whose prev_hash is not the record_hash of the device's previous link.
function findEquivocation(seqs: Map<number, ChainLink[]>): boolean {
  const hashes = new Map<number, string>();
  for (const [devSeq, links] of seqs) {
    const distinct = new Set(links.map((l) => hex(recordHash(l, l.nonce, l.ciphertextHash))));
    if (distinct.size > 1) return true;
    for (const h of distinct) hashes.set(devSeq, h);
  }
  for (const [devSeq, links] of seqs) {
    const prev = hashes.get(devSeq - 1);
    if (prev !== undefined && links.some((l) => hex(l.prevHash) !== prev)) return true;
  }
  return false;
}

function gaps(deviceId: string, present: Set<number>, highest: number, floor: number): DevSeqGap[] {
  const result: DevSeqGap[] = [];
  const sorted = [...present].filter((n) => n > floor).sort((a, b) => a - b);
  let expected = floor + 1;
  for (const n of [...sorted, highest + 1]) {
    if (n > expected) result.push({ deviceId, from: expected, to: Math.min(n - 1, highest) });
    expected = Math.max(expected, n + 1);
  }
  return result;
}

// One copy per (recordId, version, authorDeviceId); it is a row if any entry of it is not a stub.
type Copy = {
  authorDeviceId: string;
  devSeqs: number[];
  row: boolean;
  opened: boolean;
  valid: boolean;
};

// Rule 3: a copy of version n > 1 is valid if version n − 1 has a valid copy, or if its own
// dev_seq (every entry of it) is at or below its device's floor.
function versionChains(entries: readonly HeldEntry[], floors: DevSeqMap) {
  assertCounts(floors);
  const records = new Map<string, Map<number, Map<string, Copy>>>();
  for (const { link, stub, inner } of entries) {
    const { recordId, version, authorDeviceId, devSeq } = link;
    if (!Number.isSafeInteger(version) || version < 1 || version > MAX_VERSION)
      throw new RecordError('malformed');
    const versions = records.get(recordId) ?? new Map<number, Map<string, Copy>>();
    const copies = versions.get(version) ?? new Map<string, Copy>();
    const fresh: Copy = { authorDeviceId, devSeqs: [], row: false, opened: false, valid: false };
    const copy = copies.get(authorDeviceId) ?? fresh;
    copy.devSeqs.push(devSeq);
    copy.row ||= !stub;
    copy.opened ||= !stub && inner !== undefined;
    records.set(recordId, versions.set(version, copies.set(authorDeviceId, copy)));
  }
  return [...records].map(([recordId, byVersion]) => {
    const versions = [...byVersion].sort(([a], [b]) => a - b);
    const valid = new Set<number>();
    for (const [version, copies] of versions)
      for (const copy of copies.values()) {
        const floor = floors[copy.authorDeviceId] ?? 0;
        copy.valid = version === 1 || valid.has(version - 1) || Math.max(...copy.devSeqs) <= floor;
        if (copy.valid) valid.add(version);
      }
    return { recordId, versions };
  });
}

export function inflatedVersions(
  entries: readonly HeldEntry[],
  floors: DevSeqMap = {},
): VersionRef[] {
  return versionChains(entries, floors).flatMap(({ recordId, versions }) =>
    versions
      .filter(([, copies]) => ![...copies.values()].some((c) => c.valid))
      .map(([version]) => ({ recordId, version })),
  );
}

// sync-protocol § Conflicts: on a version tie the bytewise-lower author_device_id wins.
function lww(a: Copy, b: Copy): number {
  const [x, y] = [text(a.authorDeviceId), text(b.authorDeviceId)];
  const i = x.findIndex((v, j) => v !== y[j]);
  return i === -1 ? x.length - y.length : (x[i] ?? 0) - (y[i] ?? 0);
}

// Rule 3: a stub is on top when it is the LWW winner among the valid copies at the highest
// version its record has a valid copy of.
export function stubsOnTop(
  entries: readonly HeldEntry[],
  floors: DevSeqMap = {},
  keepUnopenedHigher = true,
): StubRef[] {
  return versionChains(entries, floors).flatMap(({ recordId, versions }) => {
    const top = versions
      .map(([version, copies]) => ({ version, valid: [...copies.values()].filter((c) => c.valid) }))
      .filter((v) => v.valid.length > 0)
      .at(-1);
    const winner = top?.valid.sort(lww)[0];
    if (!top || !winner) return [];
    const lowerUnopened = versions
      .filter(([version]) => version < top.version)
      .flatMap(([, copies]) => [...copies.values()])
      .filter((copy) => copy.valid && !copy.row);
    const attributedStub =
      lowerUnopened.find((copy) => copy.authorDeviceId === winner.authorDeviceId) ??
      lowerUnopened[0];
    if (winner.row && (!keepUnopenedHigher || !attributedStub || winner.opened)) return [];
    const attribution = winner.row && attributedStub ? attributedStub : winner;
    const { authorDeviceId, devSeqs } = attribution;
    return [{ recordId, version: top.version, authorDeviceId, devSeq: Math.min(...devSeqs) }];
  });
}

// Rule 4: a keyringHead is held only by the opened record with that record_hash.
export function missingKeyringHeads(entries: readonly HeldEntry[]): KeyringHead[] {
  const headKey = (h: KeyringHead) => `${h.recordId}:${String(h.version)}:${h.hash}`;
  const held = new Set(
    entries
      .filter((e) => !e.stub && e.inner !== undefined)
      .map((e) => headKey(keyringHeadOf(e.link))),
  );
  const missing = new Map<string, KeyringHead>();
  for (const { inner } of entries) {
    const head = inner?.keyringHead;
    if (head && !held.has(headKey(head))) missing.set(headKey(head), head);
  }
  return [...missing.values()];
}

export function assessSpace(
  entries: readonly HeldEntry[],
  floors: DevSeqMap = {},
  isActiveWriter: (deviceId: string) => boolean = () => true,
): SpaceIntegrity {
  assertCounts(floors);
  if (new Set(entries.map((e) => e.link.spaceId)).size > 1) throw new RecordError('malformed');
  const devices = byDevice(entries);
  const highest = new Map<string, number>();
  for (const [deviceId, seqs] of devices) highest.set(deviceId, maxOf(seqs.keys()));
  for (const { inner } of entries) {
    const seen = inner?.seen ?? {};
    assertCounts(seen);
    for (const [deviceId, n] of Object.entries(seen))
      highest.set(deviceId, Math.max(highest.get(deviceId) ?? 0, n));
  }

  const missing = [...highest].flatMap(([deviceId, top]) =>
    gaps(deviceId, new Set(devices.get(deviceId)?.keys()), top, floors[deviceId] ?? 0),
  );
  const equivocating = [...devices].filter(([, seqs]) => findEquivocation(seqs)).map(([id]) => id);
  const heads = missingKeyringHeads(entries);
  const inflated = inflatedVersions(entries, floors);
  const onTop = stubsOnTop(entries, floors);
  const active = onTop.filter((s) => isActiveWriter(s.authorDeviceId));
  return {
    complete:
      missing.length === 0 && heads.length === 0 && inflated.length === 0 && active.length === 0,
    missing,
    inflated,
    equivocating,
    missingKeyringHeads: heads,
    stubsOnTop: active,
    badgedStubs: onTop.filter((s) => !isActiveWriter(s.authorDeviceId)),
    newestEpoch: maxOf(entries.map((e) => e.link.epoch)),
  };
}

// Rule 4: seen covers every device that has written in the space and is not revoked.
export function seenFor(
  entries: readonly HeldEntry[],
  isRevoked: (deviceId: string) => boolean,
): Record<string, number> {
  const seen: Record<string, number> = {};
  for (const { link } of entries)
    if (!isRevoked(link.authorDeviceId))
      seen[link.authorDeviceId] = Math.max(seen[link.authorDeviceId] ?? 0, link.devSeq);
  return seen;
}

// Rule 7: a checkpoint's floor is the highest dev_seq up to which the device is held gap-free,
// and stays below every stub on top whose author can still write.
export function completeFloors(
  entries: readonly HeldEntry[],
  floors: DevSeqMap = {},
  isActiveWriter: (deviceId: string) => boolean = () => true,
): Record<string, number> {
  assertCounts(floors);
  const result: Record<string, number> = { ...floors };
  for (const [deviceId, seqs] of byDevice(entries)) {
    let floor = floors[deviceId] ?? 0;
    while (seqs.has(floor + 1)) floor += 1;
    if (floor > 0) result[deviceId] = floor;
  }
  for (const { authorDeviceId, devSeq } of stubsOnTop(entries, floors))
    if (isActiveWriter(authorDeviceId))
      result[authorDeviceId] = Math.min(result[authorDeviceId] ?? 0, devSeq - 1);
  return Object.fromEntries(Object.entries(result).filter(([, floor]) => floor > 0));
}

// Rule 6: right after applying a keyring change, else at most once a day per opened space.
export function checkpointDue(
  lastWrittenAtMs: number | undefined,
  nowMs: number,
  keyringChanged: boolean,
): boolean {
  if (keyringChanged || lastWrittenAtMs === undefined) return true;
  return nowMs - lastWrittenAtMs >= CHECKPOINT_INTERVAL_MS;
}
