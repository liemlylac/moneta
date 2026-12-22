import type { DynamicModule, ModuleMetadata } from '@nestjs/common';
import type { MonetaConfig } from '../config/schema.js';
import { BackgroundModule } from '../modules/background/background.module.js';
import { FederationReaderModule } from '../modules/federation_reader/federation_reader.module.js';
import { FederationSenderModule } from '../modules/federation_sender/federation_sender.module.js';
import { GenericModule } from '../modules/generic/generic.module.js';
import { KeysModule } from '../modules/keys/keys.module.js';
import { MediaModule } from '../modules/media/media.module.js';
import { MessagesModule } from '../modules/messages/messages.module.js';
import { RealtimeModule } from '../modules/realtime/realtime.module.js';
import { SyncModule } from '../modules/sync/sync.module.js';
import type { Role } from './roles.js';

const roleModules = {
  generic: GenericModule,
  sync: SyncModule,
  messages: MessagesModule,
  realtime: RealtimeModule,
  media: MediaModule,
  keys: KeysModule,
  background: BackgroundModule,
  federation_reader: FederationReaderModule,
  federation_sender: FederationSenderModule,
} satisfies Record<Role, DynamicModule['module']>;

const roles = Object.keys(roleModules) as Role[];
const federationRoles: readonly Role[] = ['federation_reader', 'federation_sender'];
const defaultRoles = roles.filter((role) => !federationRoles.includes(role));

export function buildRoleModules(config: MonetaConfig): DynamicModule[] {
  const selected = new Set(
    config.instance.roles.flatMap((role) => (role === 'all' ? defaultRoles : [role])),
  );
  for (const role of selected) {
    if (federationRoles.includes(role) && config.outbound.federation.allow.length === 0) {
      throw new Error(`${role} requires a non-empty outbound.federation.allow`);
    }
  }
  return [...selected].map((role) => ({ module: roleModules[role] }));
}

export function getSelectedRoles(imports: NonNullable<ModuleMetadata['imports']>): Role[] {
  return roles.filter((role) =>
    imports.some(
      (entry) =>
        entry === roleModules[role] ||
        (typeof entry === 'object' && 'module' in entry && entry.module === roleModules[role]),
    ),
  );
}
