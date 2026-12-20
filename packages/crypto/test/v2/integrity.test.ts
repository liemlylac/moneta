import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  assessSpace,
  CHECKPOINT_INTERVAL_MS,
  checkpointDue,
  completeFloors,
  inflatedVersions,
  missingKeyringHeads,
  purgeFloors,
  seenFor,
  writeAllowed,
  type HeldEntry,
} from '../../src/v2/integrity.js';
import {
  GENESIS_PREV_HASH,
  keyringHeadOf,
  MAX_VERSION,
  RecordError,
  recordHash,
  type ChainLink,
  type KeyringHead,
} from '../../src/v2/records.js';

const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const DEV_A = '01890a5d-ac96-774b-bcce-b302099a00a1';
const DEV_B = '01890a5d-ac96-774b-bcce-b302099a00b1';
const rid = (n: number) => `01890a5d-ac96-774b-bcce-${n.toString(16).padStart(12, '0')}`;

interface Opts {
  recordId?: string;
  version?: number;
  epoch?: number;
  stub?: boolean;
  seen?: Record<string, number>;
  keyringHead?: KeyringHead | null;
  spaceId?: string;
}

function chain(deviceId: string, count: number, opts: (i: number) => Opts = () => ({})) {
  const entries: HeldEntry[] = [];
  let prevHash: Uint8Array = GENESIS_PREV_HASH;
  for (let devSeq = 1; devSeq <= count; devSeq += 1) {
    const o = opts(devSeq);
    const link: ChainLink = {
      spaceId: o.spaceId ?? SPACE,
      recordId: o.recordId ?? rid(devSeq + (deviceId === DEV_A ? 0 : 1000)),
      epoch: o.epoch ?? 0,
      schemaVersion: 1,
      authorDeviceId: deviceId,
      version: o.version ?? 1,
      devSeq,
      prevHash,
      format: 1,
      nonce: randomBytes(24),
      ciphertextHash: sha256(randomBytes(40)),
    };
    prevHash = recordHash(link, link.nonce, link.ciphertextHash);
    const inner =
      o.stub === true ? undefined : { seen: o.seen ?? {}, keyringHead: o.keyringHead ?? null };
    entries.push({ link, stub: o.stub ?? false, ...(inner ? { inner } : {}) });
  }
  return entries;
}

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RecordError) return error.code;
  }
  return 'none';
};

describe('assessSpace — dev_seq accounting', () => {
  it('reports a gap-free space as complete', () => {
    const result = assessSpace([...chain(DEV_A, 3), ...chain(DEV_B, 2)]);
    expect(result).toMatchObject({ complete: true, missing: [], equivocating: [], inflated: [] });
  });

  it('marks the space incomplete when a (device, dev_seq) is missing', () => {
    const entries = chain(DEV_A, 5).filter((e) => e.link.devSeq !== 3);
    const result = assessSpace(entries);
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual([{ deviceId: DEV_A, from: 3, to: 3 }]);
    expect(assessSpace(entries.slice(2)).missing).toEqual([{ deviceId: DEV_A, from: 1, to: 3 }]);
  });

  it('marks the tail missing when a held seen references a newer dev_seq', () => {
    const entries = [...chain(DEV_A, 2), ...chain(DEV_B, 1, () => ({ seen: { [DEV_A]: 4 } }))];
    expect(assessSpace(entries).missing).toEqual([{ deviceId: DEV_A, from: 3, to: 4 }]);
    const unseen = chain(DEV_A, 1, () => ({ seen: { [DEV_B]: 2 } }));
    expect(assessSpace(unseen).missing).toEqual([{ deviceId: DEV_B, from: 1, to: 2 }]);
  });

  it('counts stubs and hidden-from-me records as present', () => {
    const entries = chain(DEV_A, 3, (i) => ({ stub: i === 2 }));
    entries[0] = { link: entries[0]!.link, stub: false };
    const { link } = entries[1]!;
    expect(assessSpace(entries)).toMatchObject({
      complete: false,
      missing: [],
      stubsOnTop: [{ recordId: link.recordId, version: 1, authorDeviceId: DEV_A, devSeq: 2 }],
    });
  });

  it('accepts a gap at or below the purge floor only', () => {
    const entries = chain(DEV_A, 6).filter((e) => e.link.devSeq > 4 || e.link.devSeq === 2);
    expect(assessSpace(entries, { [DEV_A]: 4 }).complete).toBe(true);
    expect(assessSpace(entries, { [DEV_A]: 3 }).missing).toEqual([
      { deviceId: DEV_A, from: 4, to: 4 },
    ]);
  });

  it('rejects malformed floors, seen values and mixed spaces', () => {
    expect(code(() => assessSpace(chain(DEV_A, 1), { [DEV_A]: 0 }))).toBe('malformed');
    const badSeen = chain(DEV_A, 1, () => ({ seen: { [DEV_B]: 1.5 } }));
    expect(code(() => assessSpace(badSeen))).toBe('malformed');
    const other = chain(DEV_B, 1, () => ({ spaceId: rid(99) }));
    expect(code(() => assessSpace([...chain(DEV_A, 1), ...other]))).toBe('malformed');
  });
});

describe('assessSpace — equivocation', () => {
  it('flags two different records at the same (device, dev_seq), even with a valid prev_hash', () => {
    const entries = chain(DEV_A, 2);
    const fork = { ...entries[1]!, link: { ...entries[1]!.link, nonce: randomBytes(24) } };
    const result = assessSpace([...entries, fork, ...chain(DEV_B, 1)]);
    expect(result.equivocating).toEqual([DEV_A]);
    expect(assessSpace([...entries, entries[1]!]).equivocating).toEqual([]);
  });

  it('flags a prev_hash that does not link to the previous record', () => {
    const entries = chain(DEV_A, 3);
    const bad = entries[2]!;
    entries[2] = { ...bad, link: { ...bad.link, prevHash: new Uint8Array(32).fill(7) } };
    expect(assessSpace(entries).equivocating).toEqual([DEV_A]);
  });

  it('checks the chain only from the oldest retained link', () => {
    const result = assessSpace(chain(DEV_A, 4).slice(2), { [DEV_A]: 2 });
    expect(result).toMatchObject({ complete: true, equivocating: [] });
  });
});

describe('inflatedVersions', () => {
  it('rejects version n without version n − 1 (inflation) and marks the space incomplete', () => {
    const ref = { recordId: rid(7), version: 2 ** 30 };
    const entries = chain(DEV_A, 1, () => ref);
    expect(inflatedVersions(entries)).toEqual([ref]);
    expect(assessSpace(entries)).toMatchObject({ complete: false, inflated: [ref] });
  });

  it('accepts a version chain kept through stubs', () => {
    const entries = chain(DEV_A, 3, (i) => ({ recordId: rid(7), version: i, stub: i < 3 }));
    expect(inflatedVersions(entries)).toEqual([]);
  });

  it('rejects every version above the first missing one (no freeze at MAX)', () => {
    for (const top of [4, MAX_VERSION]) {
      const versions = [1, top - 1, top];
      const entries = chain(DEV_A, 3, (i) => ({ recordId: rid(7), version: versions[i - 1] ?? 1 }));
      const flagged = versions.slice(1).map((version) => ({ recordId: rid(7), version }));
      expect(inflatedVersions(entries)).toEqual(flagged);
    }
  });

  it('rejects a version above 2^31 − 1', () => {
    const entries = chain(DEV_A, 1);
    const big = { ...entries[0]!, link: { ...entries[0]!.link, version: MAX_VERSION + 1 } };
    expect(code(() => inflatedVersions([big]))).toBe('malformed');
  });
});

describe('missingKeyringHeads and writeAllowed', () => {
  const [keyringV2] = chain(DEV_B, 1, () => ({ recordId: rid(50), version: 2 }));
  const head = keyringHeadOf(keyringV2!.link);

  it('blocks writing when a held record references an unknown keyringHead', () => {
    const entries = chain(DEV_A, 2, () => ({ keyringHead: head }));
    const result = assessSpace(entries);
    expect(result).toMatchObject({ complete: false, missingKeyringHeads: [head] });
    expect(writeAllowed(result, 0)).toBe(false);
  });

  it('treats a stub or an unopened copy of the keyring record as not held', () => {
    const referrer = chain(DEV_A, 1, () => ({ keyringHead: head }));
    for (const stub of [true, false])
      expect(missingKeyringHeads([{ link: keyringV2!.link, stub }, ...referrer])).toEqual([head]);
  });

  it('accepts only the referenced record', () => {
    const referrers = chain(DEV_A, 2, () => ({ keyringHead: head }));
    expect(missingKeyringHeads([keyringV2!, ...referrers])).toEqual([]);
    for (const version of [2, 3]) {
      const [other] = chain(DEV_B, 1, () => ({ recordId: rid(50), version }));
      expect(missingKeyringHeads([other!, ...referrers])).toEqual([head]);
    }
  });

  it('refuses to write under an epoch older than the newest seen', () => {
    expect(assessSpace([]).newestEpoch).toBe(0);
    const result = assessSpace(chain(DEV_A, 3, (i) => ({ epoch: i === 2 ? 2 : 1 })));
    expect(result.newestEpoch).toBe(2);
    expect(writeAllowed(result, 1)).toBe(false);
    expect(writeAllowed(result, 2)).toBe(true);
  });
});

describe('purgeFloors', () => {
  it('takes the highest floor per device among active members, skipping malformed ones', () => {
    const floors = purgeFloors(
      [
        { authorDeviceId: DEV_B, floors: { [DEV_A]: 5 } },
        { authorDeviceId: DEV_A, floors: { [DEV_A]: 3, [DEV_B]: 9 } },
        { authorDeviceId: rid(66), floors: { [DEV_A]: 100 } },
        { authorDeviceId: DEV_B, floors: { [DEV_A]: -1, [DEV_B]: 50 } },
      ],
      (id) => id !== rid(66),
    );
    expect(floors).toEqual({ [DEV_A]: 5, [DEV_B]: 9 });
  });
});

describe('checkpoint helpers', () => {
  it('seenFor lists the highest dev_seq of every non-revoked writer', () => {
    const entries = [...chain(DEV_A, 3), ...chain(DEV_B, 2)].reverse();
    expect(seenFor(entries, () => false)).toEqual({ [DEV_A]: 3, [DEV_B]: 2 });
    expect(seenFor(entries, (id) => id === DEV_B)).toEqual({ [DEV_A]: 3 });
  });

  it('completeFloors stops at the first gap and extends a known floor', () => {
    const entries = [
      ...chain(DEV_A, 5).filter((e) => e.link.devSeq !== 4),
      ...chain(DEV_B, 4).slice(2),
    ];
    expect(completeFloors(entries)).toEqual({ [DEV_A]: 3 });
    const known = { [DEV_B]: 2, [rid(66)]: 1 };
    expect(completeFloors(entries, known)).toEqual({ ...known, [DEV_A]: 3, [DEV_B]: 4 });
    expect(code(() => completeFloors(entries, { [DEV_A]: 0.5 }))).toBe('malformed');
  });

  it('checkpointDue after a keyring change or once a day', () => {
    expect(checkpointDue(undefined, 0, false)).toBe(true);
    expect(checkpointDue(1000, 1001, true)).toBe(true);
    expect(checkpointDue(1000, 1000 + CHECKPOINT_INTERVAL_MS - 1, false)).toBe(false);
    expect(checkpointDue(1000, 1000 + CHECKPOINT_INTERVAL_MS, false)).toBe(true);
  });
});
