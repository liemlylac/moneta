import { describe, expect, it } from 'vitest';
import {
  reduceWarnings,
  sentAtWarning,
  warningDetails,
  warningKey,
  type ClientWarning,
  type WarningState,
} from './warnings.js';

const space = { spaceId: 's1' };
const contact = { userId: 'u1', serverName: 'a.example' };
const item = { ...space, recordId: 'r1' };
const causes = { ...space, deviceIds: ['d1', 'd2'], recordIds: ['r1'] };
const caused = { ...causes, causeRecordId: 'e1' };
const removal = { ...space, userId: 'u1', candidateChatIds: ['c2'] };
const counted = { ...space, count: 2, recordIds: [], reasons: [] };

// [warning, 'severity blocks clearsWhen']
const ROWS: [ClientWarning, string][] = [
  [{ code: 'W1', ...contact }, 'banner none reverified'],
  [{ code: 'W1b', ...contact, reasons: [] }, 'blocking key_sharing verified_or_blocked'],
  [{ code: 'W2', ...contact }, 'blocking key_sharing directory_matches'],
  [{ code: 'W3', ...counted }, 'banner none none_invalid'],
  [
    { code: 'W4', ...space, unsignedUserIds: ['u1'], unlistedUserIds: [] },
    'banner none lists_match',
  ],
  [{ code: 'W5', ...causes, badgeOnly: false, stubOnTop: false }, 'banner none history_complete'],
  [{ code: 'W5', ...causes, badgeOnly: true, stubOnTop: false }, 'badge none history_complete'],
  [{ code: 'W5b', ...caused, badgeOnly: false }, 'blocking write cause_resolved'],
  [{ code: 'W5b', ...caused, badgeOnly: true }, 'badge none cause_resolved'],
  [{ code: 'W6', ...space, count: 1, recordIds: ['r1'] }, 'banner none keys_received'],
  [{ code: 'W7', serverName: 'a.example' }, 'blocking login user_confirms'],
  [{ code: 'W8', deviceId: 'd1', at: 5 }, 'banner none acknowledged_or_revoked'],
  [{ code: 'W9', ...causes, userId: 'u1' }, 'banner none device_revoked'],
  [{ code: 'W10', ...causes }, 'silent none never'],
  [{ code: 'W11', ...contact }, 'badge none verified'],
  [{ code: 'W12', ...item }, 'badge none stored_or_discarded'],
  [{ code: 'W13', ...item, sentAtMs: 1, receivedAtMs: 2 }, 'badge none never'],
  [{ code: 'W14', ...causes }, 'silent none never'],
  [{ code: 'W15', ...causes }, 'banner none never'],
  [{ code: 'W16', ...causes }, 'banner write fork_resolved'],
  [{ code: 'W17', ...causes }, 'banner none never'],
  [{ code: 'W18', ...item }, 'badge none re_sent'],
  [{ code: 'W19', ...causes, userId: 'u1', role: 'admin' }, 'banner write never'],
  [{ code: 'W20', ...caused, badgeOnly: false }, 'banner write branch_redone'],
  [{ code: 'W20', ...caused, badgeOnly: true }, 'badge none branch_redone'],
  [{ code: 'W21', ...causes }, 'banner write re_admitted'],
  [{ code: 'W22', ...causes }, 'banner none never'],
  [{ code: 'W23', ...item, badgeOnly: false, staleCopyShown: true }, 'badge write app_updated'],
  [{ code: 'W23', ...item, badgeOnly: true, staleCopyShown: false }, 'badge none app_updated'],
  [
    { code: 'W24', form: 'not_added', ...space, userId: 'u1', chatId: 'c1' },
    'banner none chat_link_mirrored',
  ],
  [
    { code: 'W24', form: 'can_still_read', ...removal, linkChangedByNonAdmin: false },
    'banner none chat_link_mirrored',
  ],
  [{ code: 'W24', form: 'link_changed', ...space, chatId: 'c1' }, 'banner none chat_link_mirrored'],
  [
    { code: 'space_kind_changed', ...space, pinnedKind: 'ledger', servedKind: 'chat' },
    'silent none never',
  ],
];

const emit = (state: WarningState, warning: ClientWarning) =>
  reduceWarnings(state, { type: 'emit', warning });
const dismiss = (state: WarningState, warning: ClientWarning) =>
  reduceWarnings(state, { type: 'dismiss', key: warningKey(warning) });
const dismissed = (state: WarningState, warning: ClientWarning) =>
  state.get(warningKey(warning))?.dismissed;

describe('warningDetails', () => {
  it.each(ROWS)('%j -> %s', (warning, expected) => {
    const details = warningDetails(warning);
    expect(details).toMatchObject(warning);
    expect(`${details.severity} ${details.blocks} ${details.clearsWhen}`).toBe(expected);
    expect(details.message).not.toBe('');
  });

  it('separates item badges, W3 contributions and unconfirmed balances', () => {
    const codes = (flag: 'alsoBadgesItems' | 'countsTowardW3' | 'balancesUnconfirmed') =>
      ROWS.filter(([w]) => warningDetails(w)[flag]).map(([w]) => w.code);
    expect(codes('alsoBadgesItems')).toEqual(['W6', 'W9']);
    expect(codes('countsTowardW3')).toEqual(['W10', 'W14']);
    expect(codes('balancesUnconfirmed')).toEqual(['W5', 'W23', 'W23']);
  });

  it('words counts, stubs and each W24 form', () => {
    const text = (w: ClientWarning) => warningDetails(w).message;
    const w5 = { code: 'W5', ...causes, badgeOnly: false, stubOnTop: true } as const;
    expect(text({ code: 'W3', ...space, count: 3, recordIds: [], reasons: [] })).toMatch(
      /^3 items/,
    );
    expect(text(w5)).toContain('has not re-sent');
    expect(text({ ...w5, stubOnTop: false })).not.toContain('has not re-sent');
    const w24 = { code: 'W24', ...removal } as const;
    const read = { ...w24, form: 'can_still_read', linkChangedByNonAdmin: false } as const;
    expect(text({ code: 'W24', form: 'not_added', ...space, userId: 'u1' })).toContain('not added');
    expect(text({ ...read, chatId: 'c1' })).toBe(
      "A removed user can still read this wallet's chat",
    );
    expect(text({ ...read, linkChangedByNonAdmin: true })).toBe(
      'The removed user may still read the chat; a non-admin changed the chat link',
    );
    expect(text({ code: 'W24', form: 'link_changed', ...space, chatId: 'c1' })).toContain(
      'non-admin',
    );
  });

  it('projects only explicit fields with id-like values', () => {
    const hostile = {
      code: 'W3',
      spaceId: { privateKey: 'k' },
      count: 'secret',
      recordIds: ['r1', 'a secret note', { note: 'n' }],
      reasons: ['bad_signature'],
      badgeOnly: 'yes',
      privateKey: 'k',
      payload: { amount: 1 },
    } as unknown as ClientWarning;
    const details = warningDetails(hostile);
    expect(details).toMatchObject({ recordIds: ['r1'], reasons: ['bad_signature'] });
    for (const key of ['spaceId', 'count', 'badgeOnly', 'privateKey', 'payload']) {
      expect(details).not.toHaveProperty(key);
    }
    expect(JSON.stringify(details)).not.toContain('secret');
  });

  it('lets only a true badgeOnly on W5, W5b, W20 or W23 lift a block', () => {
    const stray = (w: object) => warningDetails({ ...w, badgeOnly: true } as ClientWarning);
    expect(stray({ code: 'W1b', ...contact })).toMatchObject({ blocks: 'key_sharing' });
    expect(stray({ code: 'W7', serverName: 'a.example' })).toMatchObject({ blocks: 'login' });
    expect(stray({ code: 'W16', ...causes })).toMatchObject({
      severity: 'banner',
      blocks: 'write',
    });
    const text = { code: 'W5b', ...caused, badgeOnly: 'false' } as unknown as ClientWarning;
    expect(warningDetails(text)).toMatchObject({ severity: 'blocking', blocks: 'write' });
  });

  it('rejects an unknown code', () => {
    expect(() => warningDetails({ code: 'W99' } as unknown as ClientWarning)).toThrow(TypeError);
  });
});

describe('sentAtWarning', () => {
  const at = (sentAtMs: number) => sentAtWarning({ ...item, sentAtMs, receivedAtMs: 1_000_000 });

  it('warns only above ten minutes, either way', () => {
    expect(at(400_000)).toBeUndefined();
    expect(at(1_600_000)).toBeUndefined();
    expect(at(399_999)).toEqual({
      code: 'W13',
      ...item,
      sentAtMs: 399_999,
      receivedAtMs: 1_000_000,
    });
    expect(at(1_600_001)?.code).toBe('W13');
  });

  it('rejects times that are not safe integers', () => {
    expect(() => at(Number.NaN)).toThrow(RangeError);
    expect(() => sentAtWarning({ ...item, sentAtMs: 0, receivedAtMs: 0.5 })).toThrow(RangeError);
  });
});

describe('reduceWarnings', () => {
  const w5b = { code: 'W5b', ...caused, badgeOnly: false } as const;
  const w16: ClientWarning = { code: 'W16', ...causes };

  it('emits without mutating and resolves one warning only', () => {
    const empty: WarningState = new Map();
    const other: ClientWarning = { ...w16, spaceId: 's2' };
    const both = emit(emit(empty, w16), other);
    expect([empty.size, both.size]).toEqual([0, 2]);
    const left = reduceWarnings(both, { type: 'resolve', key: warningKey(w16) });
    expect([...left.keys()]).toEqual([warningKey(other)]);
    expect(both.size).toBe(2);
  });

  it('keys by identity, not by changing content', () => {
    expect(warningKey({ ...w5b, badgeOnly: true, recordIds: [], deviceIds: ['d2', 'd1'] })).toBe(
      warningKey(w5b),
    );
    expect(warningKey({ ...w5b, deviceIds: ['d3'] })).not.toBe(warningKey(w5b));
    const bob: ClientWarning = { code: 'W1', ...contact };
    expect(warningKey({ ...bob, serverName: 'b.example' })).not.toBe(warningKey(bob));
    const badge: ClientWarning = { code: 'W12', ...item };
    expect(warningKey({ ...badge, recordId: 'r2' })).not.toBe(warningKey(badge));
  });

  it('keys each identity field on its own', () => {
    const differ = (a: ClientWarning, b: ClientWarning) => {
      expect(warningKey(a)).not.toBe(warningKey(b));
    };
    const bob: ClientWarning = { code: 'W1', ...contact };
    differ(bob, { ...bob, userId: 'u2' });
    const own: ClientWarning = { code: 'W8', deviceId: 'd1', at: 5 };
    differ(own, { ...own, deviceId: 'd2' });
    const link = { code: 'W24', form: 'link_changed', ...space, chatId: 'c1' } as const;
    differ(link, { ...link, chatId: 'c2' });
    const added = { code: 'W24', form: 'not_added', ...space, userId: 'u1' } as const;
    const read = { ...added, form: 'can_still_read', linkChangedByNonAdmin: false } as const;
    differ(added, { ...read, candidateChatIds: [] });
  });

  it.each(['W5b', 'W20'] as const)('keeps a %s block when another cause is a badge', (code) => {
    const first = { code, ...caused, badgeOnly: false };
    const second = { ...first, causeRecordId: 'e2', badgeOnly: true };
    const state = emit(emit(new Map(), first), second);
    expect(state.get(warningKey(first))?.details.blocks).toBe('write');
    expect(state.get(warningKey(second))?.details.blocks).toBe('none');
  });

  it('keeps a dismissal for the session, per space, without lifting the block', () => {
    const other: ClientWarning = { ...w16, spaceId: 's2' };
    const state = dismiss(emit(emit(new Map(), w16), other), w16);
    expect([dismissed(state, w16), dismissed(state, other)]).toEqual([true, false]);
    expect(state.get(warningKey(w16))?.details.blocks).toBe('write');
    expect(dismissed(emit(state, w16), w16)).toBe(true);
    const resolved = reduceWarnings(state, { type: 'resolve', key: warningKey(w16) });
    expect(dismissed(emit(resolved, w16), w16)).toBe(false);
  });

  it('shows a dismissed banner again when it escalates', () => {
    const w5 = { code: 'W5', ...causes, badgeOnly: false, stubOnTop: false } as const;
    const state = dismiss(emit(new Map(), w5), w5);
    expect(dismissed(emit(state, { ...w5, badgeOnly: true }), w5)).toBe(false);
    const blocked = new Map(state);
    const held = blocked.get(warningKey(w5));
    if (held)
      blocked.set(warningKey(w5), { ...held, details: { ...held.details, blocks: 'write' } });
    expect(dismissed(emit(blocked, w5), w5)).toBe(false);
  });

  it('dismisses banners only and ignores unknown keys', () => {
    for (const warning of [w5b, { code: 'W12', ...item } as const]) {
      expect(dismissed(dismiss(emit(new Map(), warning), warning), warning)).toBe(false);
    }
    expect(dismiss(new Map(), w16).size).toBe(0);
  });
});
