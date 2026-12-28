import { expect, it, vi } from 'vitest';
import { createFixturePresenter, ScreenModel, SCREENS } from '@moneta/sync-core';
import type { ActionPort } from '@moneta/sync-core';
import { createWebScreens } from '../src/web-screens.js';

class Node {
  textContent = '';
  type = '';
  value = '';
  name = '';
  children: Node[] = [];
  events = new Map<string, (event: unknown) => unknown>();
  constructor(readonly tag = 'root') {}
  append(...nodes: Node[]) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: Node[]) {
    this.children = nodes;
  }
  addEventListener(name: string, listener: (event: unknown) => unknown) {
    this.events.set(name, listener);
  }
  get all(): Node[] {
    return [this, ...this.children.flatMap((child) => child.all)];
  }
  find(name: string) {
    return this.all.find((n) => n.name === name || n.textContent === name)!;
  }
  async submit(action: string) {
    this.all.find((n) => n.tag === 'form')!.events.get('submit')!({
      preventDefault() {},
      submitter: this.all.find((n) => n.type === 'submit' && n.value === action),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
const dom = { createElement: (tag: string) => new Node(tag) } as unknown as Document;
const root = (node: Node) => node as unknown as HTMLElement;

it('renders every screen and validates data before displaying hostile text', () => {
  const view = new Node();
  const { model } = createFixturePresenter();
  const screens = createWebScreens(dom, root(view), true, model);
  const seen = new Set<string>();
  for (const group of ['server', 'account', 'wallet', 'trust', 'sync'] as const) {
    expect(screens.show(group)).toBe(true);
    const buttons = view.all.filter(
      (n) => n.tag === 'button' && Object.hasOwn(SCREENS, n.textContent),
    );
    for (const button of buttons) {
      button.events.get('click')!(undefined);
      seen.add(model.view.screen);
    }
  }
  expect(seen).toEqual(new Set(Object.keys(SCREENS)));
  const walletId = '01890000-0000-7000-8000-000000000001';
  expect(screens.show('wallet', 'wallets', { wallets: [{ walletId, name: '<img src=x>' }] })).toBe(
    true,
  );
  expect(view.all.some((n) => n.tag === 'pre' && n.textContent.includes('<img src=x>'))).toBe(true);
  expect(() => screens.show('wallet', 'wallets', { wallets: [null] })).toThrow();
  expect(screens.show('wallet', 'login')).toBe(false);
  expect(screens.show('unknown' as 'wallet')).toBe(false);
  expect(createWebScreens(dom, root(view), false, model).show('wallet')).toBe(false);
});

it('submits masked credentials and clears fields on navigation and completion', async () => {
  const view = new Node();
  const { model, calls } = createFixturePresenter();
  const screens = createWebScreens(dom, root(view), true, model);
  screens.show('account', 'login');
  const password = view.find('password').children[0]!;
  expect(password.type).toBe('password');
  await view.submit('login');
  expect(view.find('Invalid: email, password')).toBeDefined();
  view.find('email').children[0]!.value = 'a@example.org';
  password.value = 'fixture';
  await view.submit('login');
  expect(calls).toEqual(['login']);
  expect(password.value).toBe('');
  password.value = 'fixture';
  screens.show('account', 'signup');
  expect(password.value).toBe('');
  expect(model.view.fields.every((f) => f.value === '')).toBe(true);
});

it('confirms both destructive actions and cancels a pending link without exposing errors', async () => {
  const view = new Node();
  const approveLink = vi.fn(async (_input: unknown, signal: AbortSignal) => {
    await new Promise<void>((_, reject) => {
      signal.addEventListener('abort', () => {
        reject(new Error('private'));
      });
    });
  });
  const revokeDevice = vi.fn(async () => {});
  const removeMember = vi.fn(async () => {});
  const model = new ScreenModel({
    approveLink,
    revokeDevice,
    removeMember,
  } as unknown as ActionPort);
  let confirmed = false;
  const screens = createWebScreens(dom, root(view), true, model, () => confirmed);
  for (const [group, screen, action] of [
    ['trust', 'revoke', 'revokeDevice'],
    ['wallet', 'members', 'removeMember'],
  ] as const) {
    screens.show(group, screen);
    await view.submit(action);
    expect(view.find('Confirmation declined')).toBeDefined();
  }
  expect(revokeDevice).not.toHaveBeenCalled();
  expect(removeMember).not.toHaveBeenCalled();
  confirmed = true;
  screens.show('trust', 'revoke');
  view.find('deviceId').children[0]!.value = '01890000-0000-7000-8000-000000000001';
  view.find('reason').children[0]!.value = 'retired';
  await view.submit('revokeDevice');
  expect(revokeDevice).toHaveBeenCalledOnce();
  screens.show('wallet', 'members');
  view.find('walletId').children[0]!.value = '01890000-0000-7000-8000-000000000001';
  view.find('userId').children[0]!.value = 'u_ab';
  view.find('serverName').children[0]!.value = 'example.org';
  await view.submit('removeMember');
  expect(removeMember).toHaveBeenCalledOnce();
  screens.show('account', 'linkScan');
  const qr = view.find('qr').children[0]!;
  qr.value = 'moneta://link/test';
  const pending = view.submit('approveLink');
  view.find('Cancel').events.get('click')!(undefined);
  await pending;
  expect(view.find('cancelled')).toBeDefined();
  expect(qr.value).toBe('');
  expect(view.find('private')).toBeUndefined();
});
