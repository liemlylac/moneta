import {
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

export type VersionRef = KeyringHead;

export interface SpaceIntegrity {
  complete: boolean;
  missing: DevSeqGap[];
  inflated: VersionRef[];
  equivocating: string[];
  missingKeyringHeads: KeyringHead[];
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

// Rule 7: the highest floor among valid checkpoints; a malformed one is skipped (INVARIANT #27).
export function purgeFloors(
  checkpoints: readonly CheckpointFloors[],
  isActiveMemberDevice: (deviceId: string) => boolean,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const { authorDeviceId, floors } of checkpoints) {
    if (!isActiveMemberDevice(authorDeviceId) || !Object.values(floors).every(isCount)) continue;
    for (const [deviceId, floor] of Object.entries(floors))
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

// Rule 3: every held version above the first missing one lacks a valid version n − 1.
export function inflatedVersions(entries: readonly HeldEntry[]): VersionRef[] {
  const versions = new Map<string, Set<number>>();
  for (const { link } of entries) {
    if (!Number.isSafeInteger(link.version) || link.version < 1 || link.version > MAX_VERSION)
      throw new RecordError('malformed');
    versions.set(link.recordId, (versions.get(link.recordId) ?? new Set()).add(link.version));
  }
  const result: VersionRef[] = [];
  for (const [recordId, held] of versions) {
    let firstMissing = 1;
    while (held.has(firstMissing)) firstMissing += 1;
    for (const version of held) if (version > firstMissing) result.push({ recordId, version });
  }
  return result;
}

// Rule 4: a keyringHead is held when an opened record of it at that version or newer is.
export function missingKeyringHeads(entries: readonly HeldEntry[]): KeyringHead[] {
  const fullVersion = new Map<string, number>();
  for (const { link, inner } of entries)
    if (inner !== undefined)
      fullVersion.set(link.recordId, Math.max(fullVersion.get(link.recordId) ?? 0, link.version));
  const missing = new Map<string, KeyringHead>();
  for (const { inner } of entries) {
    const head = inner?.keyringHead;
    if (head && (fullVersion.get(head.recordId) ?? 0) < head.version)
      missing.set(`${head.recordId}:${String(head.version)}`, head);
  }
  return [...missing.values()];
}

export function assessSpace(entries: readonly HeldEntry[], floors: DevSeqMap = {}): SpaceIntegrity {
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
  const inflated = inflatedVersions(entries);
  return {
    complete: missing.length === 0 && heads.length === 0 && inflated.length === 0,
    missing,
    inflated,
    equivocating,
    missingKeyringHeads: heads,
    newestEpoch: maxOf(entries.map((e) => e.link.epoch)),
  };
}

// Rule 5: never write under an older epoch, nor while a held record references a missing keyring.
export function writeAllowed(integrity: SpaceIntegrity, epoch: number): boolean {
  return integrity.missingKeyringHeads.length === 0 && epoch >= integrity.newestEpoch;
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

// Rule 7: a checkpoint's floor is the highest dev_seq up to which the device is held gap-free.
export function completeFloors(
  entries: readonly HeldEntry[],
  floors: DevSeqMap = {},
): Record<string, number> {
  assertCounts(floors);
  const result: Record<string, number> = { ...floors };
  for (const [deviceId, seqs] of byDevice(entries)) {
    let floor = floors[deviceId] ?? 0;
    while (seqs.has(floor + 1)) floor += 1;
    if (floor > 0) result[deviceId] = floor;
  }
  return result;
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
