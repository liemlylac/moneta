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
    expect(assessSpace(entries).complete).toBe(true);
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
    expect(code(() => assessSpace(chain(DEV_A, 1, () => ({ seen: { [DEV_B]: 1.5 } }))))).toBe(
      'malformed',
    );
    const other = chain(DEV_B, 1, () => ({ spaceId: rid(99) }));
    expect(code(() => assessSpace([...chain(DEV_A, 1), ...other]))).toBe('malformed');
  });

  it('reports the newest epoch held', () => {
    expect(assessSpace([]).newestEpoch).toBe(0);
    expect(assessSpace(chain(DEV_A, 3, (i) => ({ epoch: i === 2 ? 5 : 1 }))).newestEpoch).toBe(5);
  });
});

describe('assessSpace — equivocation', () => {
  it('flags two different records at the same (device, dev_seq)', () => {
    const forkA = chain(DEV_A, 2);
    const forkB = chain(DEV_A, 2).slice(1);
    const result = assessSpace([...forkA, ...forkB, ...chain(DEV_B, 1)]);
    expect(result.equivocating).toEqual([DEV_A]);
  });

  it('ignores an identical record held twice', () => {
    const entries = chain(DEV_A, 2);
    expect(assessSpace([...entries, entries[1]!]).equivocating).toEqual([]);
  });

  it('flags a prev_hash that does not link to the previous record', () => {
    const entries = chain(DEV_A, 3);
    const bad = entries[2]!;
    entries[2] = { ...bad, link: { ...bad.link, prevHash: new Uint8Array(32).fill(7) } };
    expect(assessSpace(entries).equivocating).toEqual([DEV_A]);
  });

  it('checks the chain only from the oldest retained link', () => {
    const entries = chain(DEV_A, 4).slice(2);
    expect(assessSpace(entries, { [DEV_A]: 2 })).toMatchObject({
      complete: true,
      equivocating: [],
    });
  });
});

describe('inflatedVersions', () => {
  it('rejects version n without version n − 1 (inflation)', () => {
    const entries = chain(DEV_A, 1, () => ({ recordId: rid(7), version: 2 ** 30 }));
    expect(inflatedVersions(entries)).toEqual([{ recordId: rid(7), version: 2 ** 30 }]);
    expect(assessSpace(entries).inflated).toHaveLength(1);
  });

  it('accepts a version chain kept through stubs', () => {
    const entries = chain(DEV_A, 3, (i) => ({ recordId: rid(7), version: i, stub: i < 3 }));
    expect(inflatedVersions(entries)).toEqual([]);
  });

  it('rejects only the version whose predecessor is missing', () => {
    const entries = chain(DEV_A, 3, (i) => ({ recordId: rid(7), version: [1, 3, 4][i - 1] ?? 1 }));
    expect(inflatedVersions(entries)).toEqual([{ recordId: rid(7), version: 3 }]);
  });

  it('rejects a version above 2^31 − 1', () => {
    const entries = chain(DEV_A, 1);
    const big = { ...entries[0]!, link: { ...entries[0]!.link, version: MAX_VERSION + 1 } };
    expect(code(() => inflatedVersions([big]))).toBe('malformed');
  });
});

describe('missingKeyringHeads and writeAllowed', () => {
  const head = { recordId: rid(50), version: 2 };

  it('blocks writing when a held record references an unknown keyringHead', () => {
    const entries = chain(DEV_A, 1, () => ({ keyringHead: head }));
    const result = assessSpace(entries);
    expect(result.missingKeyringHeads).toEqual([head]);
    expect(result.complete).toBe(false);
    expect(writeAllowed(result, 0)).toBe(false);
  });

  it('treats a stub of the keyring record as not held', () => {
    const entries = [
      ...chain(DEV_B, 1, () => ({ recordId: rid(50), version: 2, stub: true })),
      ...chain(DEV_A, 1, () => ({ keyringHead: head })),
    ];
    expect(missingKeyringHeads(entries)).toEqual([head]);
  });

  it('accepts the referenced version or a newer full record', () => {
    for (const version of [2, 3]) {
      const entries = [
        ...chain(DEV_B, 1, () => ({ recordId: rid(50), version })),
        ...chain(DEV_A, 2, () => ({ keyringHead: head })),
      ];
      expect(missingKeyringHeads(entries)).toEqual([]);
    }
  });

  it('refuses to write under an epoch older than the newest seen', () => {
    const result = assessSpace(chain(DEV_A, 2, (i) => ({ epoch: i })));
    expect(writeAllowed(result, 1)).toBe(false);
    expect(writeAllowed(result, 2)).toBe(true);
  });
});

describe('purgeFloors', () => {
  it('takes the highest floor per device among active member devices', () => {
    const floors = purgeFloors(
      [
        { authorDeviceId: DEV_A, floors: { [DEV_A]: 3, [DEV_B]: 9 } },
        { authorDeviceId: DEV_B, floors: { [DEV_A]: 5 } },
        { authorDeviceId: rid(66), floors: { [DEV_A]: 100 } },
      ],
      (id) => id !== rid(66),
    );
    expect(floors).toEqual({ [DEV_A]: 5, [DEV_B]: 9 });
    const bad = [{ authorDeviceId: DEV_A, floors: { [DEV_A]: -1 } }];
    expect(code(() => purgeFloors(bad, () => true))).toBe('malformed');
  });
});

describe('checkpoint helpers', () => {
  it('seenFor lists the highest dev_seq of every non-revoked writer', () => {
    const entries = [...chain(DEV_A, 3), ...chain(DEV_B, 2)];
    expect(seenFor(entries, () => false)).toEqual({ [DEV_A]: 3, [DEV_B]: 2 });
    expect(seenFor(entries, (id) => id === DEV_B)).toEqual({ [DEV_A]: 3 });
  });

  it('completeFloors stops at the first gap and extends a known floor', () => {
    const entries = [
      ...chain(DEV_A, 5).filter((e) => e.link.devSeq !== 4),
      ...chain(DEV_B, 4).slice(2),
    ];
    expect(completeFloors(entries)).toEqual({ [DEV_A]: 3 });
    expect(completeFloors(entries, { [DEV_B]: 2, [rid(66)]: 1 })).toEqual({
      [DEV_A]: 3,
      [DEV_B]: 4,
      [rid(66)]: 1,
    });
    expect(code(() => completeFloors(entries, { [DEV_A]: 0.5 }))).toBe('malformed');
  });

  it('checkpointDue after a keyring change or once a day', () => {
    expect(checkpointDue(undefined, 0, false)).toBe(true);
    expect(checkpointDue(1000, 1001, true)).toBe(true);
    expect(checkpointDue(1000, 1000 + CHECKPOINT_INTERVAL_MS - 1, false)).toBe(false);
    expect(checkpointDue(1000, 1000 + CHECKPOINT_INTERVAL_MS, false)).toBe(true);
  });
});
