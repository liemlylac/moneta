import {
  act,
  createElement,
  useContext,
  type ComponentType,
  type ContextType,
  type ReactNode,
} from 'react';
import { createRoot } from 'test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryKeyStore } from '@moneta/crypto';
import App, { DevKeyStore } from '../../src/App.js';

const peer = vi.hoisted(() => ({ register: vi.fn<(root: ComponentType) => void>() }));
vi.mock('expo', () => ({ registerRootComponent: peer.register }));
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
  expect(root).toBe(App);
  const renderer = createRoot();
  await act(async () => {
    renderer.render(createElement(root));
  });
  try {
    const shell = renderer.container.queryAll((node) => node.type === 'View')[0];
    const factory: unknown = shell?.props.createKeyStore;
    if (!isFactory(factory)) throw new Error('developer shell missing');
    const store = await factory();
    expect(store).toBeInstanceOf(MemoryKeyStore);
    expect(store.securityLevel()).toBe('software');
    const key = await store.generateSigningKey();
    expect(key.kty).toBe('EC');
    const button = renderer.container
      .queryAll((node) => node.type === 'Button')
      .find((entry) => entry.props.title === 'QR device link');
    const onPress: unknown = button?.props.onPress;
    if (!isPressHandler(onPress)) throw new Error('device link route missing');
    await act(async () => {
      onPress();
    });
    expect(renderer.container.queryAll((node) => node.type === 'Text')[0]?.children).toEqual([
      'moneta-mobile-dev-screen:linkShow',
    ]);
  } finally {
    await act(async () => {
      renderer.unmount();
    });
  }
});
