import {
  acceptShare,
  addTransaction,
  compareSas,
  createClient,
  createWallet,
  DemoError,
  DemoServer,
  editTransaction,
  injectUnknownDeviceRecord,
  readWallet,
  shareWallet,
  toHex,
  type DemoClient,
  type SasComparison,
  type WalletView,
} from './flow.js';
import { CURRENCIES, formatAmount, parseAmount, toCurrency, type Currency } from './currency.js';

type Child = Node | string;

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
const amountInput = el('input', { value: '-45000', 'aria-label': 'amount' });
const currencySelect = el(
  'select',
  { 'aria-label': 'currency' },
  ...CURRENCIES.map((c) => el('option', { value: c }, c)),
);
const noteInput = el('input', { value: 'coffee', 'aria-label': 'note' });

const short = (bytes: Uint8Array) => `${toHex(bytes).slice(0, 16)}…`;
const inputValue = (node: HTMLElement) => (node as HTMLInputElement | HTMLSelectElement).value;

function formValues(): [number, Currency, string] {
  const currency = toCurrency(inputValue(currencySelect));
  return [parseAmount(inputValue(amountInput), currency), currency, inputValue(noteInput)];
}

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

function walletView(client: DemoClient, editable: boolean): HTMLElement[] {
  const view = views.get(client.userId);
  if (view === undefined) return [el('p', { class: 'muted' }, 'No wallet open.')];
  const rows = view.transactions.map((t) =>
    el(
      'tr',
      {},
      el('td', {}, formatAmount(t.tx.amount, t.tx.currency)),
      el('td', {}, t.tx.note),
      el('td', { class: 'muted' }, `v${String(t.version)} by ${t.authorUserId}`),
      el(
        'td',
        {},
        editable
          ? button('Edit', () =>
              editTransaction(client, server, spaceId ?? '', t.recordId, ...formValues()),
            )
          : '',
      ),
    ),
  );
  const rejections = view.rejections.map((r) =>
    el(
      'li',
      { class: 'rejected' },
      `Rejected seq ${String(r.seq)} (${r.recordId.slice(0, 13)}…): ${r.message}`,
    ),
  );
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
    el('div', {}, amountInput, currencySelect, noteInput),
    button('Add transaction', async () => {
      await addTransaction(a, server, space, ...formValues());
      setStatus('Encrypted and signed on Alice’s client, then pushed to the server.');
    }),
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
    ...walletView(a, true),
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
    button('Sync and verify', () => {
      setStatus('Bob re-read every record from the server.');
    }),
    ...rollbackCaveat(),
    ...walletView(b, false),
  );
}

function renderServer(): void {
  const panel = byId('server');
  panel.replaceChildren(
    el('h2', {}, 'Server: everything it stores'),
    el(
      'p',
      { class: 'muted' },
      'Envelope fields only. No key, amount, currency, note or date reaches it.',
    ),
  );
  if (spaceId === undefined) return;
  const space = spaceId;
  const rows = server.serverView(space);
  const attacksOn = bobHasOpened();
  const header = el(
    'tr',
    {},
    ...['seq', 'record_id', 'epoch', 'schema', 'version', 'dev_seq', 'ciphertext', ''].map((h) =>
      el('th', {}, h),
    ),
  );
  const body = rows.map((r) =>
    el(
      'tr',
      r.tampered ? { class: 'tampered' } : {},
      el('td', {}, String(r.seq)),
      el('td', {}, el('code', {}, `${r.recordId.slice(0, 13)}…`)),
      el('td', {}, String(r.epoch)),
      el('td', {}, String(r.schemaVersion)),
      el('td', {}, String(r.version)),
      el('td', {}, String(r.devSeq)),
      el('td', {}, el('code', {}, `${r.ciphertextPrefix}… (${String(r.ciphertextBytes)} B)`)),
      el(
        'td',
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
  const honestIds = rows.filter((r) => !r.tampered).map((r) => r.recordId);
  panel.append(
    el('table', {}, header, ...body),
    el('h2', {}, 'Attacks'),
    attacksOn ? '' : el('p', { class: 'muted' }, 'Attacks unlock once Bob opens the wallet.'),
    button(
      'Swap ciphertexts of first two records',
      () => {
        const [a, b] = honestIds;
        if (a === undefined || b === undefined) throw new DemoError('add two transactions first');
        server.swapCiphertexts(a, b);
        setStatus('Server swapped the ciphertexts of two records.');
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
  renderAlice();
  renderServer();
  renderBob();
  renderSas();
}

render();
