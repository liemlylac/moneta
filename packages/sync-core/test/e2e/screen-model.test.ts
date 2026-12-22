import { acceptLinkQr, completeLinkOffer, createLinkOffer, decodeLinkQr } from '@moneta/crypto';
import { encodeLinkQr, generateSpaceKey } from '@moneta/crypto';
import { expect, it } from 'vitest';
import { createFixturePresenter, ScreenModel } from '../../src/presentation/screen-model.js';
import type { ActionPort } from '../../src/presentation/screen-model.js';

const self = { userId: 'u_ab', serverName: 'a.example' };

it('links a new device through its QR screen and an injected old device', async () => {
  const offer = createLinkOffer(self.serverName, self.userId);
  const secrets = generateSpaceKey();
  let relay: { ephPubOld: Uint8Array; sealed: Uint8Array } | undefined;
  const peer: Pick<ActionPort, 'approveLink'> = {
    approveLink: async ({ qr }) => {
      const { ephPubOld, channel } = acceptLinkQr(decodeLinkQr(qr), self);
      relay = { ephPubOld, sealed: channel.seal(secrets) };
    },
  };
  const newDevice = createFixturePresenter().model;
  const shownQr = newDevice.go('linkShow', { qr: encodeLinkQr(offer.qr) }).view.data;
  const shown = (shownQr as { qr: string }).qr;
  const oldDevice = new ScreenModel(peer as ActionPort);
  oldDevice.go('linkScan').set('qr', shown);
  expect(await oldDevice.submit('approveLink')).toEqual({ status: 'done' });
  expect(completeLinkOffer(offer, relay!.ephPubOld).open(relay!.sealed)).toEqual(secrets);
  newDevice.go('wallets');
  expect(JSON.stringify([newDevice.view, oldDevice.view])).not.toContain(shown);
});
