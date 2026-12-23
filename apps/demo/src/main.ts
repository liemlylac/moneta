import {
  acceptShare,
  addTransaction,
  compareSas,
  createClient,
  createWallet,
  DemoError,
  DemoServer,
  deleteTransaction,
  editTransaction,
  injectUnknownDeviceRecord,
  readWallet,
  shareWallet,
  toHex,
  type DemoClient,
  type SasComparison,
  type WalletView,
} from './flow.js';
import {
  CURRENCIES,
  formatAmount,
  parseAmount,
  toCurrency,
  toDecimalString,
  type Currency,
} from './currency.js';

type Child = Node | string;
type ShownTransaction = WalletView['transactions'][number];

function el(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function button(label: string, action: () => Promise<void> | void, enabled = true): HTMLElement {
  const b = el('button', enabled ? {} : { disabled: '' }, label);
  b.addEventListener('click', () => void run(action));
  return b;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`missing #${id}`);
  return node;
}

const server = new DemoServer();
let alice: DemoClient | undefined;
let bob: DemoClient | undefined;
let spaceId: string | undefined;
let shared = false;
let sas: SasComparison | undefined;
const views = new Map<string, WalletView>();

const short = (bytes: Uint8Array) => `${toHex(bytes).slice(0, 16)}…`;
const inputValue = (node: HTMLElement) => (node as HTMLInputElement | HTMLSelectElement).value;

interface TransactionForm {
  amount: HTMLElement;
  currency: HTMLElement;
  note: HTMLElement;
  values: () => [number, Currency, string];
}

function transactionForm(
  owner: string,
  amount: string,
  note: string,
  currency: Currency = 'VND',
): TransactionForm {
  const amountInput = el('input', { value: amount, 'aria-label': `${owner} amount` });
  const currencySelect = el(
    'select',
    { 'aria-label': `${owner} currency` },
    ...CURRENCIES.map((c) => el('option', { value: c }, c)),
  );
  (currencySelect as HTMLSelectElement).value = currency;
  const noteInput = el('input', { value: note, 'aria-label': `${owner} note` });
  return {
    amount: amountInput,
    currency: currencySelect,
    note: noteInput,
    values: () => {
      const chosen = toCurrency(inputValue(currencySelect));
      return [parseAmount(inputValue(amountInput), chosen), chosen, inputValue(noteInput)];
    },
  };
}

const formFields = (form: TransactionForm) => el('div', {}, form.amount, form.currency, form.note);

const aliceForm = transactionForm('Alice', '-45000', 'coffee');
const bobForm = transactionForm('Bob', '-120000', 'groceries');
const inlineEdits = new Map<string, { recordId: string; form: TransactionForm }>();
let focusAfterRender: HTMLElement | undefined;
const swapSelects = ['first record to swap', 'second record to swap'].map((label) =>
  el('select', { 'aria-label': label }),
);

function setStatus(text: string, error = false): void {
  const status = byId('status');
  status.textContent = text;
  status.className = error ? 'status error' : 'status';
}

async function run(action: () => Promise<void> | void): Promise<void> {
  try {
    await action();
    sync();
  } catch (e) {
    if (!(e instanceof DemoError)) {
      setStatus(`Unexpected error: ${e instanceof Error ? e.message : String(e)}`, true);
      throw e;
    }
    setStatus(e.message, true);
  }
  render();
}

function sync(): void {
  if (spaceId === undefined) return;
  for (const client of [alice, bob])
    if (client?.wallets.has(spaceId)) views.set(client.userId, readWallet(client, server, spaceId));
}

function identity(client: DemoClient): HTMLElement {
  return el(
    'div',
    { class: 'muted' },
    el('div', {}, `device ${client.cert.deviceId.slice(0, 13)}… (${client.cert.securityLevel})`),
    el('div', {}, 'UMK ', el('code', {}, short(client.keys.umk.publicKey))),
    el('div', {}, 'UEK ', el('code', {}, short(client.keys.uek.publicKey))),
  );
}

function editRow(
  client: DemoClient,
  space: string,
  t: ShownTransaction,
  form: TransactionForm,
): HTMLElement {
  const save = async () => {
    await editTransaction(client, server, space, t.recordId, ...form.values());
    inlineEdits.delete(client.userId);
    setStatus(`${client.userId} wrote a new signed version of the transaction.`);
  };
  const cancel = () => {
    inlineEdits.delete(client.userId);
    setStatus('');
  };
  const row = el(
    'tr',
    { class: 'editing' },
    el('td', {}, form.amount, form.currency),
    el('td', {}, form.note),
    versionCell(t),
    el('td', {}, button('Save', save), button('Cancel', cancel)),
  );
  row.addEventListener('keydown', (event) => {
    if (event.isComposing || event.repeat) return;
    if (event.key === 'Escape') void run(cancel);
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) void run(save);
  });
  return row;
}

const versionCell = (t: ShownTransaction) =>
  el('td', { class: 'muted' }, `v${String(t.version)} by ${t.authorUserId}`);

function startEdit(client: DemoClient, t: ShownTransaction): void {
  const { amount, currency, note } = t.tx;
  const form = transactionForm(
    `${client.userId} edit`,
    toDecimalString(amount, currency),
    note ?? '',
    currency,
  );
  inlineEdits.set(client.userId, { recordId: t.recordId, form });
  setStatus('');
  focusAfterRender = form.amount;
}

function walletView(client: DemoClient, space: string): HTMLElement[] {
  const view = views.get(client.userId);
  if (view === undefined) return [el('p', { class: 'muted' }, 'No wallet open.')];
  const edit = inlineEdits.get(client.userId);
  const rows = view.transactions.map((t) => {
    if (edit?.recordId === t.recordId) return editRow(client, space, t, edit.form);
    return el(
      'tr',
      {},
      el('td', {}, formatAmount(t.tx.amount, t.tx.currency)),
      el('td', {}, t.tx.note ?? ''),
      versionCell(t),
      el(
        'td',
        {},
        button('Edit', () => {
          startEdit(client, t);
        }),
        button('Delete', async () => {
          await deleteTransaction(client, server, space, t.recordId);
          setStatus(
            `${client.userId} wrote a signed, encrypted deletion; the server keeps the record.`,
          );
        }),
      ),
    );
  });
  const rejections = view.rejections.map((r) => {
    const where =
      r.recordId === undefined
        ? 'a pull entry'
        : `seq ${String(r.seq)} (${r.recordId.slice(0, 13)}…)`;
    return el('li', { class: 'rejected' }, `Rejected ${where}: ${r.message}`);
  });
  const balances = CURRENCIES.flatMap((currency) => {
    const total = view.balances[currency];
    if (total === undefined) return [];
    const text = `Balance ${currency}: ${formatAmount(total, currency)}`;
    return [el('div', { class: 'balance' }, text)];
  });
  return [
    ...balances,
    el('table', {}, ...rows),
    rejections.length > 0
      ? el('ul', {}, ...rejections)
      : el('p', { class: 'ok' }, 'Every record verified.'),
  ];
}

function addButton(client: DemoClient, space: string, form: TransactionForm): HTMLElement {
  return button('Add transaction', async () => {
    await addTransaction(client, server, space, ...form.values());
    setStatus(`Encrypted and signed on the client of ${client.userId}, then pushed to the server.`);
  });
}

function fillSwapSelects(recordIds: string[]): void {
  let other = '';
  swapSelects.forEach((select) => {
    const chosen = inputValue(select);
    select.replaceChildren(
      ...recordIds.map((id, i) => el('option', { value: id }, recordLabel(id, i))),
    );
    const free = recordIds.filter((id) => id !== other);
    other = free.includes(chosen) ? chosen : (free[0] ?? '');
    (select as HTMLSelectElement).value = other;
  });
}

const recordLabel = (recordId: string, index: number) =>
  `#${String(index + 1)} …${recordId.slice(-6)}`;

const bobHasOpened = () => spaceId !== undefined && bob?.wallets.has(spaceId) === true;

function rollbackCaveat(): HTMLElement[] {
  if (!server.servesOlderVersion()) return [];
  return [
    el(
      'p',
      { class: 'rejected' },
      'The server is serving an older version of a record. A reader who never saw the newer ' +
        'version cannot detect this yet (EC-32).',
    ),
  ];
}

function renderAlice(): void {
  const panel = byId('alice');
  panel.replaceChildren(el('h2', {}, 'Alice (client)'));
  if (alice === undefined) {
    panel.append(
      button('1. Generate Alice’s keys + device', async () => {
        alice = await createClient('u_alice', server);
        setStatus('Alice has a UMK, a UEK and a device certificate signed by her UMK.');
      }),
    );
    return;
  }
  const a = alice;
  panel.append(identity(a));
  if (spaceId === undefined) {
    panel.append(
      button('2. Create wallet', () => {
        spaceId = createWallet(a);
        setStatus('Wallet created with a random epoch key that never leaves Alice’s client.');
      }),
    );
    return;
  }
  const space = spaceId;
  panel.append(
    formFields(aliceForm),
    addButton(a, space, aliceForm),
    button(
      '4. Share with Bob',
      () => {
        if (bob === undefined) throw new DemoError('generate Bob’s keys first');
        shareWallet(a, server, space, bob.userId);
        shared = true;
        setStatus(
          'Epoch key sealed to Bob’s UEK with HPKE; the server stores only the sealed blob.',
        );
      },
      !shared,
    ),
    ...walletView(a, space),
  );
}

function renderBob(): void {
  const panel = byId('bob');
  panel.replaceChildren(el('h2', {}, 'Bob (client)'));
  if (bob === undefined) {
    panel.append(
      button('3. Generate Bob’s keys + device', async () => {
        bob = await createClient('u_bob', server);
        setStatus('Bob has his own UMK, UEK and device certificate.');
      }),
    );
    return;
  }
  const b = bob;
  panel.append(identity(b));
  if (spaceId === undefined || !b.wallets.has(spaceId)) {
    const space = spaceId;
    panel.append(
      button(
        '5. Open the shared wallet',
        () => {
          if (space === undefined) throw new DemoError('Alice has not created a wallet yet');
          acceptShare(b, server, space);
          setStatus('Bob opened the sealed key and verified every record before showing it.');
        },
        shared,
      ),
    );
    return;
  }
  panel.append(
    formFields(bobForm),
    addButton(b, spaceId, bobForm),
    button('Sync and verify', () => {
      setStatus('Bob re-read every record from the server.');
    }),
    ...rollbackCaveat(),
    ...walletView(b, spaceId),
  );
}

function renderServer(): void {
  const panel = byId('server');
  panel.replaceChildren(
    el('h2', {}, 'Server: everything it stores'),
    el(
      'p',
      { class: 'muted' },
      'v1 wire JSON, byte fields shortened. No key, amount, currency, note or date reaches it.',
    ),
  );
  if (spaceId === undefined) return;
  const space = spaceId;
  const rows = server.serverView(space);
  const attacksOn = bobHasOpened();
  const entries = rows.map((r, i) =>
    el(
      'div',
      { class: r.tampered ? 'entry tampered' : 'entry' },
      el('strong', {}, `${recordLabel(r.recordId, i)} `),
      el('code', {}, r.wire),
      el(
        'div',
        {},
        button(
          'Flip byte',
          () => {
            server.flipCiphertextByte(r.recordId);
            setStatus('Server flipped one ciphertext byte.');
          },
          attacksOn,
        ),
        button(
          'Serve older',
          () => {
            server.serveOlderVersion(r.recordId);
            setStatus('Server now serves an older version of this record.');
          },
          attacksOn,
        ),
      ),
    ),
  );
  fillSwapSelects(rows.map((r) => r.recordId));
  panel.append(
    ...entries,
    ...server
      .malformedEntries(space)
      .map((wire) => el('div', { class: 'entry tampered' }, el('code', {}, wire))),
    el('h2', {}, 'Attacks'),
    attacksOn ? '' : el('p', { class: 'muted' }, 'Attacks unlock once Bob opens the wallet.'),
    el('div', {}, ...swapSelects),
    button(
      'Swap ciphertexts of the chosen records',
      () => {
        const [a, b] = swapSelects.map(inputValue);
        if (!a || !b) throw new DemoError('add two transactions first');
        server.swapCiphertexts(a, b);
        setStatus('Server swapped the ciphertexts of the chosen records.');
      },
      attacksOn,
    ),
    button(
      'Inject record from unknown device',
      async () => {
        await injectUnknownDeviceRecord(server, space, 'u_alice');
        setStatus('Server injected +999,999,999 ₫ signed by a device claiming to be Alice.');
      },
      attacksOn,
    ),
    button(
      'Inject malformed entry',
      () => {
        server.injectMalformedEntry(space);
        setStatus('Server adds an entry with an unknown key to every pull page.');
      },
      attacksOn,
    ),
    button('Restore honest server', () => {
      server.restore();
      setStatus('Server serves the honest records again.');
    }),
  );
}

function renderSas(): void {
  const panel = byId('sas');
  panel.replaceChildren(el('h2', {}, '6. Compare safety codes (SAS)'));
  const a = alice;
  const b = bob;
  panel.append(
    button(
      'Compare SAS between Alice and Bob',
      () => {
        if (a === undefined || b === undefined) throw new DemoError('create both users first');
        sas = compareSas(a, b);
        setStatus(sas.match ? 'Codes match: both marked verified.' : 'Codes differ: do not trust.');
      },
      bobHasOpened(),
    ),
  );
  if (sas === undefined) return;
  panel.append(
    el('p', {}, `Alice sees: ${sas.emojiA.join('  ')} · ${sas.digitsA.join('-')}`),
    el('p', {}, `Bob sees: ${sas.emojiB.join('  ')} · ${sas.digitsB.join('-')}`),
    el('p', { class: sas.match ? 'ok' : 'rejected' }, sas.match ? 'Match' : 'Mismatch'),
  );
}

function render(): void {
  const focused = focusAfterRender ?? document.activeElement;
  focusAfterRender = undefined;
  renderAlice();
  renderServer();
  renderBob();
  renderSas();
  if (focused instanceof HTMLInputElement && focused.isConnected) focused.focus();
}

render();
