import { act, createElement, useContext, type ContextType, type ReactNode } from 'react';
import { createRoot, type Root } from 'test-renderer';
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest';
import type { ScreenId } from '@moneta/sync-core';
import App, { DevKeyStore } from '../src/App.js';
import { devRoutes } from '../src/routes.js';

vi.mock('react-native', () => ({
  Button: 'Button',
  Text: 'Text',
  View: ({ children }: { children: ReactNode }) =>
    createElement('View', { createKeyStore: useContext(DevKeyStore) }, children),
}));

function isPressHandler(value: unknown): value is () => void {
  return typeof value === 'function';
}

function isFactory(value: unknown): value is NonNullable<ContextType<typeof DevKeyStore>> {
  return typeof value === 'function';
}

let renderer: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  renderer = createRoot();
});
afterEach(async () => {
  await act(async () => {
    renderer.unmount();
  });
  vi.unstubAllGlobals();
});

it('renders and selects every roadmap route in developer mode', async () => {
  vi.stubGlobal('__DEV__', true);
  const expected = [
    'server',
    'signup',
    'login',
    'recoveryDisplay',
    'recoveryConfirm',
    'escrow',
    'restore',
    'linkShow',
    'linkScan',
    'sas',
    'wallets',
    'transaction',
    'invite',
    'devices',
    'revoke',
  ];
  expect(devRoutes().map(([id]) => id)).toEqual(expected);
  expectTypeOf<ReturnType<typeof devRoutes>[number][0]>().toEqualTypeOf<ScreenId>();
  await act(async () => {
    renderer.render(createElement(App));
  });
  const buttons = renderer.container.queryAll((node) => node.type === 'Button');
  expect(buttons.map((button): unknown => button.props.title)).toEqual(
    devRoutes().map(([, title]) => title),
  );
  const text = () => renderer.container.queryAll((node) => node.type === 'Text')[0]?.children;
  expect(text()).toEqual(['moneta-mobile-dev-screen:server']);
  for (const [index, button] of buttons.entries()) {
    const onPress: unknown = button.props.onPress;
    const route = expected[index];
    if (!isPressHandler(onPress) || route === undefined) throw new Error('route missing');
    await act(async () => {
      onPress();
    });
    expect(text()).toEqual(['moneta-mobile-dev-screen:' + route]);
  }
});

it('provides no routes or developer root in production', async () => {
  vi.stubGlobal('__DEV__', false);
  expect(devRoutes()).toEqual([]);
  await act(async () => {
    renderer.render(createElement(App));
  });
  expect(renderer.container.children).toEqual([]);
});

it('opens the software store only on demand and propagates missing randomness', async () => {
  vi.stubGlobal('__DEV__', true);
  vi.stubGlobal('crypto', undefined);
  await act(async () => {
    renderer.render(createElement(App));
  });
  const shell = renderer.container.queryAll((node) => node.type === 'View')[0];
  const factory: unknown = shell?.props.createKeyStore;
  if (!isFactory(factory)) throw new Error('developer shell missing');
  await expect(factory()).rejects.toThrow('crypto.getRandomValues must be defined');
});
