import {
  acceptLinkQr,
  completeLinkOffer,
  createLinkOffer,
  decodeLinkQr,
  encodeLinkQr,
  generateSpaceKey,
} from '@moneta/crypto';
import { createFixturePresenter, ScreenModel } from '@moneta/sync-core';
import type { ActionPort } from '@moneta/sync-core';
import { expect, it } from 'vitest';
import { createWebScreens } from '../../src/web-screens.js';

it('hands a displayed link directly to the old device and clears it on navigation', async () => {
  const self = { serverName: 'example.org', userId: 'u_ab' };
  const offer = createLinkOffer(self.serverName, self.userId);
  const secrets = generateSpaceKey();
  let displayed = '';
  const dom = {
    createElement: (tag: string) => ({
      set textContent(value: string) {
        if (tag === 'pre') displayed = value;
      },
      append() {},
      replaceChildren() {
        displayed = '';
      },
      addEventListener() {},
    }),
  } as unknown as Document;
  const root = { replaceChildren() {} } as unknown as HTMLElement;
  const model = createFixturePresenter().model;
  const screens = createWebScreens(dom, root, true, model);
  screens.show('account', 'linkShow', { qr: encodeLinkQr(offer.qr) });
  const shown = displayed;
  expect(shown.startsWith('moneta://link/')).toBe(true);
  let matched = false;
  const peer = new ScreenModel({
    approveLink: async ({ qr }: { qr: string }) => {
      const old = acceptLinkQr(decodeLinkQr(qr), self);
      const opened = completeLinkOffer(offer, old.ephPubOld).open(old.channel.seal(secrets));
      matched = opened.every((byte, index) => byte === secrets[index]);
    },
  } as unknown as ActionPort);
  peer.go('linkScan').set('qr', shown);
  expect(await peer.submit('approveLink')).toEqual({ status: 'done' });
  expect(matched).toBe(true);
  screens.show('wallet', 'wallets');
  expect(displayed).toBe('');
  expect(model.view.data).toBeUndefined();
  expect(peer.view.fields[0]?.value).toBe('');
});
