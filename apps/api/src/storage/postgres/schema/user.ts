import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, time } from './columns.js';

export const users = pgTable('users', {
  userId: text('user_id').primaryKey(),
  emailHash: text('email_hash').notNull(),
  opaqueRecord: bytea('opaque_record'),
  version: integer('version').notNull(),
  deletedAt: time('deleted_at'),
});

export const devices = pgTable(
  'devices',
  {
    userId: text('user_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    publicKey: bytea('public_key').notNull(),
    jkt: bytea('jkt').notNull(),
    // Devices.list answers in registration order.
    registeredAt: time('registered_at')
      .notNull()
      .default(sql`clock_timestamp()`),
    revokedAt: time('revoked_at'),
    revocation: bytea('revocation'),
    deactivatedAt: time('deactivated_at'),
    lastActiveAt: time('last_active_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.deviceId] }),
    unique('devices_user_public_key').on(t.userId, t.publicKey),
    unique('devices_user_jkt').on(t.userId, t.jkt),
  ],
);

export const deviceCerts = pgTable(
  'device_certs',
  {
    userId: text('user_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    certificate: bytea('certificate').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceId] })],
);

// One row per family: no old token hashes are kept.
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    userId: text('user_id').notNull(),
    familyId: uuid('family_id').notNull(),
    jkt: bytea('jkt').notNull(),
    deviceId: uuid('device_id'),
    endsAt: time('ends_at'),
    issuedAt: time('issued_at'),
    lastActivityAt: time('last_activity_at'),
    absoluteEndsAt: time('absolute_ends_at'),
    idleLifetimeMs: bigint('idle_lifetime_ms', { mode: 'number' }),
    idleEndsAt: time('idle_ends_at'),
    tokenHash: bytea('token_hash').notNull(),
    revoked: boolean('revoked').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.familyId] })],
);

export const userSpaces = pgTable(
  'user_spaces',
  { userId: text('user_id').notNull(), spaceId: uuid('space_id').notNull() },
  (t) => [primaryKey({ columns: [t.userId, t.spaceId] })],
);

export const userKeys = pgTable('user_keys', {
  userId: text('user_id').primaryKey(),
  umkPub: bytea('umk_pub').notNull(),
  uekBinding: bytea('uek_binding').notNull(),
  backupBlob: bytea('backup_blob').notNull(),
  handleClaim: bytea('handle_claim'),
  rotations: bytea('rotations')
    .array()
    .notNull()
    .default(sql`'{}'`),
  // The last accepted KeyRotation request, to recognise a repeat.
  lastRotation: jsonb('last_rotation'),
});

export const escrow = pgTable('escrow', {
  userId: text('user_id').primaryKey(),
  activePairId: uuid('active_pair_id'),
  attempts: integer('attempts').notNull().default(0),
});

export const escrowPairs = pgTable(
  'escrow_pairs',
  {
    userId: text('user_id').notNull(),
    // UUIDv7, so it also gives the creation order of pending pairs.
    pairId: uuid('pair_id').notNull(),
    opaqueRecord: bytea('opaque_record').notNull(),
    pepper: bytea('pepper').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pairId] })],
);

// Charges that can still be refunded.
export const escrowCharges = pgTable(
  'escrow_charges',
  { userId: text('user_id').notNull(), chargeId: uuid('charge_id').notNull() },
  (t) => [primaryKey({ columns: [t.userId, t.chargeId] })],
);

export const inboxMessages = pgTable(
  'inbox_messages',
  {
    userId: text('user_id').notNull(),
    // UUIDv7, so it also gives the enqueue order.
    messageId: uuid('message_id').notNull(),
    deviceId: uuid('device_id'),
    ephPubNew: bytea('eph_pub_new'),
    kind: text('kind').notNull(),
    fromDeviceId: uuid('from_device_id'),
    ciphertext: bytea('ciphertext').notNull(),
    expiresAt: time('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.messageId] }),
    index('inbox_messages_device').on(t.userId, t.deviceId, t.messageId),
    index('inbox_messages_offer').on(t.userId, t.ephPubNew, t.messageId),
  ],
);

export const inboxOffers = pgTable(
  'inbox_offers',
  {
    userId: text('user_id').notNull(),
    ephPubNew: bytea('eph_pub_new').notNull(),
    expiresAt: time('expires_at').notNull(),
    ended: boolean('ended').notNull().default(false),
    claimedBy: uuid('claimed_by'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.ephPubNew] })],
);

// Removed rows stay: period limits still count them.
export const media = pgTable(
  'media',
  {
    userId: text('user_id').notNull(),
    objectId: uuid('object_id').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    createdAt: time('created_at').notNull(),
    completedAt: time('completed_at'),
    removed: boolean('removed').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.objectId] })],
);

export const userOutbox = pgTable(
  'user_outbox',
  {
    userId: text('user_id').notNull(),
    localId: uuid('local_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    leasedUntil: time('leased_until'),
    processedAt: time('processed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.localId] }),
    index('user_outbox_pending')
      .on(t.localId)
      .where(sql`${t.processedAt} is null`),
  ],
);
