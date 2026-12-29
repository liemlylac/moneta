import type { z } from 'zod';
type Field = { schema: z.ZodType; choices?: readonly string[]; kind: string };
import { act, createElement } from 'react';
import { createRoot } from 'test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ACTIONS, SCREENS, type ScreenId } from '@moneta/sync-core';
import { createLinkOffer, encodeLinkQr } from '@moneta/crypto';
import App from '../src/App.js';
import { MobileScreen } from '../src/mobile-screens.js';
import { devRoutes } from '../src/routes.js';
async function fire(fn: unknown, value?: string) {
  if (typeof fn !== 'function') throw Error('Missing callback');
  const call = fn as (v?: string) => void;
  await act(async () => {
    call(value);
  });
}
const hosts = vi.hoisted(() => ['Button', 'Text', 'TextInput', 'View', 'ScrollView']);
vi.mock('react-native', () => Object.fromEntries(hosts.map((name) => [name, name])));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('__DEV__', true);
  root = createRoot();
});
afterEach(async () => {
  await fire(root.unmount.bind(root));
  vi.unstubAllGlobals();
});
const nodes = (kind: string) => root.container.queryAll((n) => n.type === kind);
const shown = (text: string) => nodes('Text').some((n) => n.children.includes(text));
async function press(title: string) {
  const fn: unknown = nodes('Button').find((n) => n.props.title === title)?.props.onPress;
  await fire(fn);
}
const id = '01900000-0000-7000-8000-000000000002';
const values: Record<string, string> = {
  serverName: 'example.org',
  email: 'a@example.org',
  password: 'test',
  word1: 'one',
  word2: 'two',
  escrowPassword: 'temporary',
  recoveryKey: 'word '.repeat(12),
  username: 'alice',
  handle: '@alice:example.org',
  name: 'Wallet',
  currency: 'USD',
  baseCurrency: 'USD',
  userId: 'u_abc',
  amount: '-125',
  occurredAt: '123',
  qr: encodeLinkQr(createLinkOffer('example.org').qr),
};
it('navigates, cancels and submits every simulation', async () => {
  await act(async () => {
    root.render(createElement(App));
  });
  for (const screen of Object.keys(SCREENS) as ScreenId[]) {
    await press(devRoutes().find(([key]) => key === screen)?.[1] ?? screen);
    expect(shown('moneta-mobile-dev-screen:' + screen)).toBe(true);
    await press('Cancel');
    expect(shown('cancelled')).toBe(true);
    for (const action of SCREENS[screen].actions) {
      await press(action);
      await press('Cancel');
      expect(nodes('Button').some((n) => n.props.title === 'Confirm ' + action)).toBe(false);
      const fields = Object.entries<Field>(ACTIONS[action]);
      if (fields.some(([, f]) => !f.schema.safeParse(undefined).success)) {
        await press(action);
        await press('Confirm ' + action);
        expect(
          nodes('Text').some((n) =>
            n.children.some((c) => typeof c === 'string' && c.startsWith('Invalid:')),
          ),
        ).toBe(true);
      }
      for (const [name, field] of fields) {
        if (field.choices) {
          await press(field.choices[1] ?? '');
          continue;
        }
        const input = nodes('TextInput').find((n) => n.props.accessibilityLabel === name);
        expect(input?.props.secureTextEntry).toBe(field.kind === 'secret');
        const change: unknown = input?.props.onChangeText;
        await fire(change, values[name] ?? id);
      }
      await press(action);
      await press('Confirm ' + action);
      expect(shown('done'), action).toBe(true);
    }
  }
});
it('renders neither entry in production', async () => {
  vi.stubGlobal('__DEV__', false);
  await act(async () => {
    root.render(createElement(App));
  });
  expect(root.container.children).toEqual([]);
  await act(async () => {
    root.render(createElement(MobileScreen, { screen: 'linkShow' }));
  });
  expect(root.container.children).toEqual([]);
});
