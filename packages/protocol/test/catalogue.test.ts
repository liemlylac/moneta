import { expect, it } from 'vitest';
import * as S from '../src/index.js';

// Every endpoint of docs/client-api.md under API_PREFIX.
const CATALOGUE = {
  auth: `registerStart registerFinish verifyEmail loginStart loginFinish refresh logout
    passwordLoginStart passwordRegisterStart passwordRegisterFinish resetRequest resetStart
    resetFinish`,
  sso: 'native start callback callbackForm exchange',
  devices: 'list register deactivate revoke',
  keys: `firstUpload ownPublic directory getBackup putBackup publishRevocation publishRotation
    inboxSend inboxList inboxAck escrowRegisterStart escrowRegisterFinish escrowPairs
    escrowCheckStart escrowCheckFinish escrowConfirm escrowDelete`,
  users: `claimUsername releaseUsername lookup createInvite previewInvite getPresenceSettings
    putPresenceSettings`,
  contacts: 'request list ackSent listBlocks accept ignore block unblock',
  spaces: 'list members',
  sync: 'pull push',
  messages: 'pull push',
  media: 'presignUpload completeUpload presignDownload delete localPut localGet',
  pushers: 'register delete',
  realtime: 'ticket',
};

it('has in ENDPOINTS exactly the catalogue', () => {
  const ids = Object.entries(CATALOGUE).flatMap(([group, names]) =>
    names.split(/\s+/).map((name) => `${group}.${name}`),
  );
  expect(S.ENDPOINTS.map((e) => e.id).sort()).toEqual(ids.sort());
});

// The one named exception: the WebSocket upgrade has no registry entry.
it('leaves GET /realtime and the push gateway out', () => {
  const paths = S.ENDPOINTS.map((e) => e.path);
  expect(paths).not.toContain('/realtime');
  expect(paths.filter((path) => path.includes('/push/'))).toEqual([]);
});
