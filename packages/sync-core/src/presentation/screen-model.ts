import { Currency, DeviceCert, Role, ServerName, TransactionPayload } from '@moneta/schema';
import { UserId, Username } from '@moneta/schema';
import { z } from 'zod';

interface Field<S extends z.ZodType = z.ZodType> {
  kind: 'text' | 'secret' | 'integer' | 'choice';
  schema: S;
  choices?: readonly string[];
  initial?: string;
}
const field = <S extends z.ZodType>(kind: Field['kind'], schema: S): Field<S> => ({ kind, schema });
const text = <S extends z.ZodType>(schema: S) => field('text', schema);
const secret = <S extends z.ZodType>(schema: S) => field('secret', schema);
const choice = (choices: [string, ...string[]], initial?: string): Field<z.ZodType<string>> => {
  const base = { kind: 'choice' as const, schema: z.enum(choices), choices };
  return initial ? { ...base, initial } : base;
};
const id = z.uuidv7();
const name = z.string().min(1).max(100);
// Parsed from digits only, so an amount never passes through a float (INVARIANT #6).
const integer = z
  .string()
  .regex(/^(0|-?[1-9][0-9]*)$/)
  .transform(Number)
  .pipe(z.int());
const password = secret(z.string().min(1).max(1024));
const word = secret(z.string().regex(/^[a-z]+$/));
const login = { email: text(z.email()), password };
const user = { userId: text(UserId), serverName: text(ServerName) };
const handle = z
  .string()
  .transform((value) => /^@([^:]+):(.+)$/.exec(value)?.slice(1) ?? [])
  .pipe(z.tuple([Username, ServerName]));
const qr = z.string().startsWith('moneta://link/').max(2048);

export const ACTIONS = {
  connect: { serverName: text(ServerName) },
  createAccount: login,
  login,
  signInGoogle: {},
  signInApple: {},
  confirmSaved: {},
  confirmRecovery: { word1: word, word2: word },
  setEscrow: { escrowPassword: secret(z.string().min(8).max(1024)) },
  disableEscrow: {},
  restoreWithEscrow: { escrowPassword: password },
  restoreWithRecoveryKey: {
    recoveryKey: secret(z.string().regex(/^\s*([a-z]+\s+){11}[a-z]+\s*$/i)),
  },
  startLink: {},
  approveLink: { qr: secret(qr) },
  claimUsername: { username: text(Username) },
  removeUsername: {},
  lookupUsername: { handle: text(handle) },
  acceptContact: { requestId: text(id) },
  ignoreContact: { requestId: text(id) },
  confirmSas: {},
  rejectSas: {},
  createWallet: { name: text(name), baseCurrency: text(Currency) },
  openWallet: { walletId: text(id) },
  saveTransaction: {
    walletId: text(id),
    recordId: text(id.optional()),
    amount: field('integer', integer),
    currency: text(Currency),
    occurredAt: field('integer', integer.pipe(z.number().nonnegative())),
    categoryId: text(TransactionPayload.shape.categoryId),
    note: text(TransactionPayload.shape.note),
    merchant: text(TransactionPayload.shape.merchant),
  },
  invite: { walletId: text(id), ...user, history: choice(['from-join', 'all'], 'from-join') },
  removeMember: { walletId: text(id), ...user },
  revokeDevice: {
    deviceId: text(DeviceCert.shape.deviceId),
    reason: choice(['retired', 'compromised']),
  },
} satisfies Record<string, Record<string, Field>>;

export type ActionName = keyof typeof ACTIONS;
export type ActionInput<A extends ActionName> = {
  [F in keyof (typeof ACTIONS)[A]]: (typeof ACTIONS)[A][F] extends Field<infer S>
    ? z.output<S>
    : never;
};
export type ActionPort = {
  [A in ActionName]: (input: ActionInput<A>, signal: AbortSignal) => Promise<void>;
};

interface Screen {
  actions: readonly ActionName[];
  data?: z.ZodType;
  notice?: string;
}
const list = <S extends z.ZodRawShape>(shape: S) => z.array(z.strictObject(shape));
const person = { userId: UserId, serverName: ServerName };
const words = z.array(z.string().regex(/^[a-z]+$/)).length(12);
const contacts = list({ ...person, verified: z.boolean() });
const requests = list({ ...person, requestId: id });
const digits = z.array(z.string().regex(/^[0-9]{4}$/)).length(3);
const wallets = list({ walletId: id, name });
const members = list({ ...person, role: Role });
const devices = list({
  deviceId: DeviceCert.shape.deviceId,
  securityLevel: DeviceCert.shape.securityLevel,
});
const data = <S extends z.ZodRawShape>(shape: S) => z.strictObject(shape);
const NO_CLAWBACK = 'Removing a member does not take back data they already downloaded.';
export const SCREENS = {
  server: { actions: ['connect'] },
  signup: { actions: ['createAccount', 'signInGoogle', 'signInApple'] },
  login: { actions: ['login', 'signInGoogle', 'signInApple'] },
  recoveryDisplay: { actions: ['confirmSaved'], data: data({ words }) },
  recoveryConfirm: {
    actions: ['confirmRecovery'],
    data: data({ positions: z.array(z.int().min(1).max(12)).length(2) }),
  },
  escrow: { actions: ['setEscrow', 'disableEscrow'], notice: 'Do not reuse a password.' },
  restore: { actions: ['restoreWithEscrow', 'restoreWithRecoveryKey'] },
  linkShow: { actions: ['startLink'], data: data({ qr }) },
  linkScan: { actions: ['approveLink'] },
  username: { actions: ['claimUsername', 'removeUsername'] },
  contacts: {
    actions: ['lookupUsername', 'acceptContact', 'ignoreContact'],
    data: data({ contacts, requests }),
  },
  sas: {
    actions: ['confirmSas', 'rejectSas'],
    data: data({ emoji: z.array(z.string()).length(7), digits }),
  },
  wallets: { actions: ['createWallet', 'openWallet'], data: data({ wallets }) },
  transaction: { actions: ['saveTransaction'] },
  invite: { actions: ['invite'] },
  members: { actions: ['removeMember'], data: data({ members }), notice: NO_CLAWBACK },
  devices: { actions: [], data: data({ devices }) },
  revoke: { actions: ['revokeDevice'] },
} satisfies Record<string, Screen>;

export type ScreenId = keyof typeof SCREENS;
export type SubmitResult =
  | { status: 'done' | 'busy' }
  | { status: 'invalid'; fields: string[] }
  | { status: 'failed' | 'cancelled'; error: unknown };

const fieldsOf = (action: ActionName) => Object.entries<Field>(ACTIONS[action]);

export class ScreenModel {
  #screen: ScreenId = 'server';
  #values = new Map<string, string>();
  #data: unknown;
  #pending: AbortController | undefined;
  #failed = false;

  constructor(private readonly port: ActionPort) {}

  #fields() {
    return new Map(SCREENS[this.#screen].actions.flatMap(fieldsOf));
  }

  get view() {
    const { actions, notice }: Screen = SCREENS[this.#screen];
    const fields = [...this.#fields()].map(([key, { kind, choices }]) => {
      const value = this.#values.get(key) ?? '';
      const shown = kind === 'secret' && value ? '••••••' : value;
      return { name: key, kind, value: shown, choices };
    });
    const status = this.#pending ? 'busy' : this.#failed ? 'failed' : 'idle';
    return { screen: this.#screen, actions, notice, fields, data: this.#data, status };
  }

  go(to: ScreenId, data?: unknown): this {
    const next: Screen = SCREENS[to];
    const schema = data === undefined ? undefined : (next.data ?? z.never());
    const parsed = schema?.parse(data);
    this.cancel();
    this.#pending = undefined;
    this.#failed = false;
    this.#screen = to;
    this.#data = parsed;
    this.#values = new Map(
      [...this.#fields()].flatMap(([key, { initial }]) => (initial ? [[key, initial]] : [])),
    );
    return this;
  }

  set(key: string, value: unknown): this {
    if (!this.#fields().has(key)) throw new Error('unknown field');
    this.#values.set(key, z.string().parse(value));
    return this;
  }

  cancel(): void {
    this.#pending?.abort();
  }

  async submit(action: ActionName): Promise<SubmitResult> {
    const { actions }: Screen = SCREENS[this.#screen];
    if (!actions.includes(action)) throw new Error('unknown action');
    if (this.#pending) return { status: 'busy' };
    const fields = fieldsOf(action);
    const input = z
      .strictObject(Object.fromEntries(fields.map(([key, f]) => [key, f.schema])))
      .safeParse(
        Object.fromEntries(fields.map(([key]) => [key, this.#values.get(key) || undefined])),
      );
    if (!input.success) {
      return { status: 'invalid', fields: input.error.issues.map((i) => String(i.path[0])) };
    }
    const pending = new AbortController();
    this.#pending = pending;
    this.#failed = false;
    let result: SubmitResult;
    try {
      const port = this.port as Record<ActionName, (i: unknown, s: AbortSignal) => Promise<void>>;
      await port[action](input.data, pending.signal);
      // A port that finished despite a cancel did act, and the caller has to know.
      result = { status: 'done' };
    } catch (error) {
      result = { status: pending.signal.aborted ? 'cancelled' : 'failed', error };
    }
    // After a navigation the outcome belongs to the caller only, not to the new screen.
    if (this.#pending === pending) {
      this.#pending = undefined;
      this.#failed = result.status === 'failed';
      for (const [key, { kind }] of fields) if (kind === 'secret') this.#values.delete(key);
    }
    return result;
  }
}

/** Every action succeeds and only its name is kept, never its input. */
export function createFixturePresenter() {
  const calls: ActionName[] = [];
  const succeed = (action: ActionName) => () => Promise.resolve(void calls.push(action));
  const names = Object.keys(ACTIONS) as ActionName[];
  const port = Object.fromEntries(names.map((n) => [n, succeed(n)])) as unknown as ActionPort;
  return { model: new ScreenModel(port), calls };
}
