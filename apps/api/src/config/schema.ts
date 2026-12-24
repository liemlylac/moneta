import { z } from 'zod';
import * as admin from './sections/admin.js';
import * as caches from './sections/caches.js';
import * as email from './sections/email.js';
import * as escrow from './sections/escrow.js';
import * as federation from './sections/federation.js';
import * as instance from './sections/instance.js';
import * as limits from './sections/limits.js';
import * as media from './sections/media.js';
import * as observability from './sections/observability.js';
import * as outbound from './sections/outbound.js';
import * as password from './sections/password.js';
import * as presence from './sections/presence.js';
import * as push from './sections/push.js';
import * as rateLimits from './sections/rate-limits.js';
import * as redis from './sections/redis.js';
import * as registration from './sections/registration.js';
import * as retention from './sections/retention.js';
import * as server from './sections/server.js';
import * as sessions from './sections/sessions.js';
import * as sso from './sections/sso.js';
import * as storage from './sections/storage.js';
import * as tasks from './sections/tasks.js';
import * as terms from './sections/terms.js';
import * as usernames from './sections/usernames.js';

export const secretPaths: readonly string[] = [
  admin,
  caches,
  email,
  escrow,
  federation,
  instance,
  limits,
  media,
  observability,
  outbound,
  password,
  presence,
  push,
  rateLimits,
  redis,
  registration,
  retention,
  server,
  sessions,
  sso,
  storage,
  tasks,
  terms,
  usernames,
].flatMap((section) => section.secretPaths);

export const monetaConfigSchema = z
  .strictObject({
    instance: instance.instanceSchema,
    server: server.serverSchema,
    registration: registration.registrationSchema,
    usernames: usernames.usernamesSchema,
    password: password.passwordSchema,
    sessions: sessions.sessionsSchema,
    sso: sso.ssoSchema,
    escrow: escrow.escrowSchema,
    rate_limits: rateLimits.rateLimitsSchema,
    limits: limits.limitsSchema,
    storage: storage.storageSchema,
    redis: redis.redisSchema,
    media: media.mediaSchema,
    presence: presence.presenceSchema,
    ephemeral: presence.ephemeralSchema,
    push: push.pushSchema,
    outbound: outbound.outboundSchema,
    federation: federation.federationSchema,
    email: email.emailSchema,
    retention: retention.retentionSchema,
    terms: terms.termsSchema,
    observability: observability.observabilitySchema,
    caches: caches.cachesSchema,
    admin: admin.adminSchema,
    tasks: tasks.tasksSchema,
    tasks_concurrency: tasks.tasksConcurrencySchema,
    cors: tasks.corsSchema,
  })
  .superRefine((config, ctx) => {
    const { roles } = config.instance;
    if (config.storage.driver === 'memory' && !(roles.length === 1 && roles[0] === 'all')) {
      ctx.addIssue({
        code: 'custom',
        path: ['storage', 'driver'],
        message: 'memory needs instance.roles [all]: it cannot be shared between processes',
      });
    }
    const { enabled, requires_email_verification, hide_email_in_use } = config.registration;
    if (enabled && requires_email_verification && config.email.from === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['email', 'from'],
        message:
          'required by registration.requires_email_verification when registration is enabled',
      });
    }
    const emailRegistration = enabled && config.password.enabled;
    if (emailRegistration && hide_email_in_use && !requires_email_verification) {
      ctx.addIssue({
        code: 'custom',
        path: ['registration', 'hide_email_in_use'],
        message: 'true needs registration.requires_email_verification: true for email registration',
      });
    }
  });

export type MonetaConfig = z.infer<typeof monetaConfigSchema>;
