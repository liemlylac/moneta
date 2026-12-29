import { act, createElement } from 'react';
import { createRoot } from 'test-renderer';
import { expect, it, vi } from 'vitest';
import {
  acceptLinkQr,
  completeLinkOffer,
  createLinkOffer,
  decodeLinkQr,
  encodeLinkQr,
} from '@moneta/crypto';
import type { ActionPort } from '@moneta/sync-core';
import { MobileScreen } from '../../src/mobile-screens.js';
async function fire(fn: unknown, value?: string) {
  if (typeof fn !== 'function') throw Error('Missing callback');
  const call = fn as (v?: string) => void;
  await act(async () => {
    call(value);
  });
}
const hosts = vi.hoisted(() => ['Button', 'Text', 'TextInput', 'View', 'ScrollView']);
vi.mock('react-native', () => Object.fromEntries(hosts.map((name) => [name, name])));
it('scans locally, requires approval, and aborts the peer on cancel', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('__DEV__', true);
  const root = createRoot();
  const offer = createLinkOffer('example.org');
  const received: number[] = [];
  const approveLink = vi.fn<ActionPort['approveLink']>(async ({ qr }, signal) => {
    const peer = acceptLinkQr(decodeLinkQr(qr), { serverName: 'example.org', userId: 'u_abc' });
    received.push(
      ...completeLinkOffer(offer, peer.ephPubOld).open(peer.channel.seal(Uint8Array.of(42))),
    );
    await new Promise<void>((_, reject) => {
      signal.addEventListener('abort', () => {
        reject(new Error('private'));
      });
    });
  });
  const port = { approveLink } as unknown as ActionPort;
  const nodes = (kind: string) => root.container.queryAll((n) => n.type === kind);
  const press = async (title: string) => {
    const callback: unknown = nodes('Button').find((n) => n.props.title === title)?.props.onPress;
    await fire(callback);
  };
  try {
    const show = async (data: unknown) => {
      await act(async () => {
        root.render(
          createElement(MobileScreen, {
            screen: 'linkShow',
            port,
            data,
            key: data === null ? 'bad' : 'ok',
          }),
        );
      });
    };
    await show(null);
    expect(nodes('Text')[0]?.children).toEqual(['Screen unavailable']);
    await show({ qr: encodeLinkQr(offer.qr) });
    const qr = nodes('Text')
      .flatMap((n) => n.children)
      .find((v) => typeof v === 'string' && v.startsWith('moneta://link/'));
    await act(async () => {
      root.render(createElement(MobileScreen, { screen: 'linkScan', port }));
    });
    if (typeof qr !== 'string') throw Error('QR missing');
    const scan: unknown = nodes('TextInput')[0]?.props.onChangeText;
    await fire(scan, 'moneta://link/bad');
    await press('approveLink');
    await press('Confirm approveLink');
    expect(approveLink.mock.calls.length).toBe(0);
    await fire(scan, qr);
    await press('approveLink');
    expect(approveLink.mock.calls.length).toBe(0);
    await press('Confirm approveLink');
    expect(received).toEqual([42]);
    await press('Cancel');
    expect(approveLink.mock.calls[0]?.[1].aborted).toBe(true);
    expect(nodes('Text').flatMap((n) => n.children)).toContain('cancelled');
    approveLink.mockRejectedValueOnce(new Error('private'));
    await fire(nodes('TextInput')[0]?.props.onChangeText, qr);
    await press('approveLink');
    await press('Confirm approveLink');
    expect(nodes('Text').flatMap((n) => n.children)).toContain('failed');
  } finally {
    await fire(root.unmount.bind(root));
    vi.unstubAllGlobals();
  }
});
