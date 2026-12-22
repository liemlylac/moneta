import { describe, expect, it } from 'vitest';
import * as s from '../src/index.js';

const id = '01890a5d-ac96-774b-bcce-b302099a8057';
const at = 1_765_800_000_000;
const b64 = (n: number) => s.toBase64url(new Uint8Array(n));
const attachment = { id, mimeType: 'image/png', size: 10, wrappedFileKey: b64(72) };
const tx = { kind: 'transaction', amount: -5, currency: 'VND', occurredAt: at, attachments: [] };
const category = { kind: 'category', name: 'Food', icon: 'i', color: 'c' };
const walletMeta = { kind: 'wallet_meta', name: 'Home', baseCurrency: 'VND' };
const budget = { kind: 'budget', amount: 9, currency: 'VND', period: 'monthly', categoryId: id };
const snapCategory = { recordId: id, name: 'Food' };
const snapBudget = { recordId: id, amount: 1, currency: 'USD', period: 'weekly' };
const config = {
  walletMeta: { name: 'Home', baseCurrency: 'VND' },
  categories: [snapCategory],
  budgets: [snapBudget],
};
const vnd = { currency: 'VND', amount: 100 };
const balances = [vnd, { currency: 'USD', amount: -1 }];
const snapshot = { kind: 'opening_snapshot', balances, config };
const adjustment = { kind: 'balance_adjustment', currency: 'VND', delta: -3, at };
const who = { userId: 'u_abc234', serverName: 'example.com' };
const sealed = { ...who, role: 'admin', enc: b64(32), ct: b64(81) };
const signed = (object: object) => ({ object, signature: b64(64) });
const revocation = { ...who, deviceId: id, reason: 'retired', revokedAt: at, cutoffs: [] };
const [key, next] = [b64(32), 'B'.repeat(42) + 'A'];
const rotation = { ...who, oldUmkPub: key, newUmkPub: next, newUekPub: key };
const both = { old: b64(64), new: b64(64) };
const fixtures: Record<(typeof s.RECORD_KINDS)[number], object> = {
  transaction: tx,
  category,
  wallet_meta: walletMeta,
  budget,
  opening_snapshot: snapshot,
  balance_adjustment: adjustment,
  linked_chat: { kind: 'linked_chat', chatSpaceId: id },
  message: { kind: 'message', body: 'hi', sentAt: at, attachments: [] },
  contact: { kind: 'contact', ...who, umkPub: b64(32), verified: true, pinnedAt: at },
  cross_sign: { kind: 'cross_sign', ...signed({ ...who, umkPub: b64(32) }) },
  device_revocation: { kind: 'device_revocation', ...signed(revocation) },
  umk_rotation: { kind: 'umk_rotation', object: rotation, signatures: both },
  checkpoint: { kind: 'checkpoint', floors: { [id]: 1 } },
  membership: { kind: 'membership', action: 'add', ...who, role: 'member' },
  key_share: { kind: 'key_share', ...who, enc: b64(32), ct: b64(105) },
  member_list: { kind: 'member_list', members: [{ ...who, role: 'admin' }] },
  epoch: { kind: 'epoch', epoch: 0, sealed: [sealed] },
};

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;
const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
const code = (i: number) =>
  `A${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`;

describe('RecordPayload', () => {
  it('lists exactly the kinds of crypto-spec § Record kinds', () => {
    const table =
      'transaction category wallet_meta budget opening_snapshot balance_adjustment linked_chat message contact cross_sign device_revocation umk_rotation checkpoint membership key_share member_list epoch';
    expect([...s.RECORD_KINDS].sort()).toEqual(table.split(' ').sort());
  });

  it.each(s.RECORD_KINDS)('parses %s unchanged and rejects an unknown key', (kind) => {
    expect(s.RecordPayload.parse(fixtures[kind])).toEqual(fixtures[kind]);
    expect(ok(s.RecordPayload, { ...fixtures[kind], extra: 1 })).toBe(false);
  });

  it('rejects an unknown kind and a missing kind', () => {
    expect(ok(s.RecordPayload, { ...tx, kind: 'linked_wallet' })).toBe(false);
    const { kind: _kind, ...rest } = category;
    expect(ok(s.RecordPayload, rest)).toBe(false);
  });

  it('keeps the message refinement', () => {
    const empty = { kind: 'message', body: '', sentAt: at };
    expect(ok(s.RecordPayload, empty)).toBe(false);
    expect(ok(s.RecordPayload, { ...empty, attachments: [attachment] })).toBe(true);
  });
});

describe('Money and Currency', () => {
  it.each([1.5, 2 ** 53, -(2 ** 53), '1', NaN, Infinity])('Money rejects %s', (value) => {
    expect(ok(s.Money, value)).toBe(false);
  });

  it.each(['vnd', 'VNDD', 'VN', 'V1D', ' VND'])('Currency rejects %s', (value) => {
    expect(ok(s.Currency, value)).toBe(false);
  });

  it.each([
    ['transaction', s.TransactionPayload, tx, 'amount', 'currency'],
    ['wallet_meta', s.WalletMetaPayload, walletMeta, undefined, 'baseCurrency'],
    ['budget', s.BudgetPayload, budget, 'amount', 'currency'],
    ['balance_adjustment', s.BalanceAdjustmentPayload, adjustment, 'delta', 'currency'],
  ])('both are applied by %s', (_kind, schema, value, money, currency) => {
    expect(ok(schema, { ...value, [currency]: 'usd' })).toBe(false);
    if (money === undefined) return;
    expect(ok(schema, { ...value, [money]: 2 ** 53 })).toBe(false);
    expect(ok(schema, { ...value, [money]: 0.5 })).toBe(false);
  });
});

describe('Attachment', () => {
  it.each([
    ['71-byte key', { wrappedFileKey: b64(71) }],
    ['73-byte key', { wrappedFileKey: b64(73) }],
    ['padded key', { wrappedFileKey: `${b64(72)}=` }],
    ['uppercase id', { id: id.toUpperCase() }],
    ['negative size', { size: -1 }],
    ['float size', { size: 1.5 }],
    ['v1 nonce', { nonce: 'n' }],
    ['no size', { size: undefined }],
    ['no mimeType', { mimeType: undefined }],
  ])('rejects %s', (_name, change) => {
    expect(ok(s.Attachment, { ...attachment, ...change })).toBe(false);
  });
});

describe('ledger payload limits', () => {
  it.each([-1, 1.5, 2 ** 53])('rejects occurredAt and at = %s', (value) => {
    expect(ok(s.TransactionPayload, { ...tx, occurredAt: value })).toBe(false);
    expect(ok(s.BalanceAdjustmentPayload, { ...adjustment, at: value })).toBe(false);
  });

  it('bounds transaction text, attachments, fxRateMicro and categoryId', () => {
    const full = { note: 'a'.repeat(2000), merchant: 'a'.repeat(200) };
    expect(
      ok(s.TransactionPayload, { ...tx, ...full, attachments: many(20, () => attachment) }),
    ).toBe(true);
    for (const change of [
      { note: 'a'.repeat(2001) },
      { merchant: 'a'.repeat(201) },
      { attachments: many(21, () => attachment) },
      { fxRateMicro: 1.5 },
      { fxRateMicro: 2 ** 53 },
      { categoryId: id.toUpperCase() },
      { categoryId: null },
    ]) {
      expect(ok(s.TransactionPayload, { ...tx, ...change }), Object.keys(change)[0]).toBe(false);
    }
  });

  it('bounds names, the budget period and message references', () => {
    expect(ok(s.CategoryPayload, { ...category, name: 'a'.repeat(101) })).toBe(false);
    expect(ok(s.WalletMetaPayload, { ...walletMeta, name: 'a'.repeat(101) })).toBe(false);
    expect(ok(s.BudgetPayload, { ...budget, period: 'yearly' })).toBe(false);
    expect(ok(s.BudgetPayload, { ...budget, categoryId: 'x' })).toBe(false);
    const message = { kind: 'message', body: 'x', sentAt: at };
    expect(ok(s.MessagePayload, { ...message, replyTo: id.toUpperCase() })).toBe(false);
    expect(ok(s.MessagePayload, { ...message, txRef: id.toUpperCase() })).toBe(false);
  });

  it('rejects a zero delta, a non-canonical umkPub and an unsafe pinnedAt', () => {
    expect(ok(s.BalanceAdjustmentPayload, { ...adjustment, delta: 0 })).toBe(false);
    const contact = fixtures.contact;
    expect(ok(s.ContactPayload, { ...contact, umkPub: `${'A'.repeat(42)}B` })).toBe(false);
    expect(ok(s.ContactPayload, { ...contact, pinnedAt: 2 ** 53 })).toBe(false);
  });
});

describe('OpeningSnapshotPayload', () => {
  const withConfig = (change: object) => ({ ...snapshot, config: { ...config, ...change } });

  it('accepts empty lists without walletMeta, and lists at their caps', () => {
    const empty = { balances: [], config: { categories: [], budgets: [] } };
    expect(ok(s.OpeningSnapshotPayload, { ...snapshot, ...empty })).toBe(true);
    const full = withConfig({
      categories: many(200, () => snapCategory),
      budgets: many(100, () => snapBudget),
    });
    const hundred = many(100, (i) => ({ currency: code(i), amount: i }));
    expect(ok(s.OpeningSnapshotPayload, { ...full, balances: hundred })).toBe(true);
  });

  it('rejects a duplicate currency and more than 100 balances', () => {
    const twice = [vnd, { ...vnd, amount: 2 }];
    expect(ok(s.OpeningSnapshotPayload, { ...snapshot, balances: twice })).toBe(false);
    const tooMany = many(101, (i) => ({ currency: code(i), amount: i }));
    expect(ok(s.OpeningSnapshotPayload, { ...snapshot, balances: tooMany })).toBe(false);
  });

  it.each([
    ['201 categories', { categories: many(201, () => snapCategory) }],
    ['101 budgets', { budgets: many(101, () => snapBudget) }],
    ['missing categories', { categories: undefined }],
    ['missing budgets', { budgets: undefined }],
    ['unknown config key', { members: [] }],
    ['category without recordId', { categories: [{ name: 'x' }] }],
    ['category with kind', { categories: [{ ...snapCategory, kind: 'category' }] }],
    ['long category name', { categories: [{ ...snapCategory, name: 'a'.repeat(101) }] }],
    ['budget without recordId', { budgets: [{ ...snapBudget, recordId: undefined }] }],
    ['budget float', { budgets: [{ ...snapBudget, amount: 1.5 }] }],
    ['budget unknown key', { budgets: [{ ...snapBudget, extra: 1 }] }],
    ['walletMeta currency', { walletMeta: { name: 'x', baseCurrency: 'vnd' } }],
    ['walletMeta unknown key', { walletMeta: { ...config.walletMeta, extra: 1 } }],
  ])('rejects %s', (_name, change) => {
    expect(ok(s.OpeningSnapshotPayload, withConfig(change))).toBe(false);
  });

  it('rejects a bad balance currency or amount, and an unknown balance key', () => {
    for (const change of [{ currency: 'vnd' }, { amount: 1.5 }, { amount: 2 ** 53 }, { x: 1 }]) {
      const bad = [{ currency: 'VND', amount: 1, ...change }];
      expect(ok(s.OpeningSnapshotPayload, { ...snapshot, balances: bad })).toBe(false);
    }
  });
});
