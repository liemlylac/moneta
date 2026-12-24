import { encodeServerKey } from '@moneta/crypto';
import { DiscoveryDocument, KNOWN_CAPABILITIES } from '@moneta/protocol';
import { ConfigError, type MonetaConfig } from '../config/index.js';

function capabilities({ instance, sso }: MonetaConfig): string[] {
  const [google, apple, chat, historyFromJoin] = KNOWN_CAPABILITIES;
  const messages = instance.roles.some((role) => role === 'all' || role === 'messages');
  return [
    { name: google, on: sso.native.google.enabled && sso.native.google.client_ids.length > 0 },
    { name: apple, on: sso.native.apple.enabled && sso.native.apple.client_ids.length > 0 },
    { name: chat, on: messages },
    { name: historyFromJoin, on: true },
  ]
    .filter(({ on }) => on)
    .map(({ name }) => name);
}

export function buildDiscoveryDocument(
  config: MonetaConfig,
  serverPublicKey: Uint8Array,
): DiscoveryDocument & Record<string, unknown> {
  const { server, registration, terms } = config;
  const { provider, site_key: siteKey } = registration.captcha;
  const parsed = DiscoveryDocument.safeParse({
    serverName: server.server_name,
    apiBase: server.public_base_url,
    versions: ['v1'],
    capabilities: capabilities(config),
    registration: {
      enabled: registration.enabled,
      requiresToken: registration.requires_token,
      requiresEmailVerification: registration.requires_email_verification,
      captcha: provider === 'none' ? { provider } : { provider, siteKey },
    },
    terms: { required: terms.require_at_registration, documents: terms.documents },
    serverKey: encodeServerKey(serverPublicKey),
  });
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map(({ path, message }) => ({
        key: `discovery.${path.join('.')}`,
        reason: message,
      })),
    );
  }
  const collisions = Object.keys(server.discovery_extra).filter((key) =>
    Object.hasOwn(DiscoveryDocument.shape, key),
  );
  if (collisions.length > 0) {
    throw new ConfigError(
      collisions.map((key) => ({
        key: `server.discovery_extra.${key}`,
        reason: 'cannot override a discovery document key',
      })),
    );
  }
  return { ...parsed.data, ...server.discovery_extra };
}
