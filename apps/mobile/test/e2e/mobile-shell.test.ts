import { createElement, type ComponentType, type ContextType } from 'react';
import { Button, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryKeyStore } from '@moneta/crypto';
import App, { DevKeyStore } from '../../src/App.js';

const peer = vi.hoisted(() => ({ register: vi.fn<(root: ComponentType) => void>() }));
vi.mock('expo', () => ({ registerRootComponent: peer.register }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  peer.register.mockClear();
});

it('registers the Expo root and traverses routes using the software store factory', async () => {
  vi.stubGlobal('__DEV__', true);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await import('../../src/index.js');
  expect(peer.register).toHaveBeenCalledTimes(1);
  const root = peer.register.mock.calls[0]?.[0];
  if (!root) throw new Error('root was not registered');
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(root));
  });
  try {
    const shell = renderer.root.findByType(App).children[0];
    if (!shell || typeof shell === 'string') throw new Error('developer shell missing');
    const factory = shell.props.createKeyStore as NonNullable<ContextType<typeof DevKeyStore>>;
    const store = await factory();
    expect(store).toBeInstanceOf(MemoryKeyStore);
    expect(store.securityLevel()).toBe('software');
    const key = await store.generateSigningKey();
    expect(key.kty).toBe('EC');
    const button = renderer.root
      .findAllByType(Button)
      .find((entry) => entry.props.title === 'QR device link');
    if (!button) throw new Error('device link route missing');
    act(() => button.props.onPress());
    expect(renderer.root.findByType(Text).props.children).toBe('moneta-mobile-dev-screen:linkShow');
  } finally {
    act(() => renderer.unmount());
  }
});
