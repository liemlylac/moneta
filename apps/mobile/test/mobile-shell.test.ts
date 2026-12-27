import { createElement, type ContextType } from 'react';
import { Button, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest';
import type { ScreenId } from '@moneta/sync-core';
import App, { DevKeyStore } from '../src/App.js';
import { devRoutes } from '../src/routes.js';

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
  if (renderer) act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

it('renders and selects every roadmap route in developer mode', () => {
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
  act(() => {
    renderer = create(createElement(App));
  });
  const buttons = renderer.root.findAllByType(Button);
  expect(buttons.map((button) => button.props.title)).toEqual(
    devRoutes().map(([, title]) => title),
  );
  expect(renderer.root.findByType(Text).props.children).toBe('moneta-mobile-dev-screen:server');
  for (const [index, button] of buttons.entries()) {
    act(() => button.props.onPress());
    expect(renderer.root.findByType(Text).props.children).toBe(
      'moneta-mobile-dev-screen:' + expected[index],
    );
  }
});

it('provides no routes or developer root in production', () => {
  vi.stubGlobal('__DEV__', false);
  expect(devRoutes()).toEqual([]);
  act(() => {
    renderer = create(createElement(App));
  });
  expect(renderer.toJSON()).toBeNull();
});

it('opens the software store only on demand and propagates missing randomness', async () => {
  vi.stubGlobal('__DEV__', true);
  vi.stubGlobal('crypto', undefined);
  act(() => {
    renderer = create(createElement(App));
  });
  const shell = renderer.root.findByType(App).children[0];
  if (!shell || typeof shell === 'string') throw new Error('developer shell missing');
  const factory = shell.props.createKeyStore as NonNullable<ContextType<typeof DevKeyStore>>;
  await expect(factory()).rejects.toThrow('crypto.getRandomValues must be defined');
});
