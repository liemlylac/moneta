import { SignedDeviceCert } from '@moneta/schema';
import { z } from 'zod';
import { readCertificates, type LookupContext } from '../local/certificate-store.js';
import { epochMemberHints, type RecordEnvelope } from '@moneta/crypto';
import { ENDPOINTS, SPACES_ENDPOINTS, MAX_PULL_LIMIT, type Endpoint } from '@moneta/protocol';
import type { AuthorContext, AuthorLookup } from '../local/authorship.js';
import type { LocalStore } from '../local/local-store.js';
import type { TrustStore, SpaceKind } from '../local/trust-store.js';
import type { ClientWarning } from '../local/warnings.js';
import { mergeDirectory } from '../sync/directory.js';
import { decodePage, encodeBatch } from '../sync/wire-pages.js';
import { RequestError, type createRequestClient } from './request.js';
type Client = Pick<ReturnType<typeof createRequestClient>, 'call'>;
function endpoint(id: string) {
  const result = ENDPOINTS.find((e) => e.id === id);
  if (!result) throw new Error('missing sync endpoint');
  return result;
}
type SpaceRoute = (typeof SPACES_ENDPOINTS)[number];
const route = <I extends SpaceRoute['id']>(id: I) => endpoint(id) as Extract<SpaceRoute, { id: I }>;
export function createRemoteSync(
  { call }: Client,
  trust: TrustStore,
  context: LookupContext,
  warn: (warning: ClientWarning) => void,
) {
  const { ownUser } = context;
  const { serverName } = ownUser;
  const last = new Map<string, SpaceKind>();
  async function list() {
    const result = await call(route('spaces.list'));
    for (const space of result.spaces) {
      const { spaceId, kind: servedKind } = space;
      if ((await trust.pinSpaceKind(spaceId, servedKind)) === 'conflict') {
        const pinnedKind = await kindOf(spaceId);
        if (last.get(spaceId) !== servedKind)
          warn({ code: 'space_kind_changed', spaceId, pinnedKind, servedKind });
        space.kind = pinnedKind;
      }
      last.set(spaceId, servedKind);
    }
    return result.spaces;
  }
  async function optional<E extends Endpoint>(e: E, params: object) {
    try {
      return await call(e, { params });
    } catch (error) {
      if (
        error instanceof RequestError &&
        error.endpointId === e.id &&
        (error.failure === 'invalid_response' ||
          error.details.code === 'not_found' ||
          error.details.code === 'forbidden')
      )
        return undefined;
      throw error;
    }
  }
  async function directory(userId: string) {
    const raw = await optional(endpoint('keys.directory'), { userId });
    const heldCerts = await readCertificates(context.certificates);
    const user = { userId, serverName };
    const result = await mergeDirectory(trust, { ...context, heldCerts }, user, raw);
    // Derived IDs bind the owner and DSK, so a foreign claim cannot pass admission
    // without a hash collision. Retain this check as defense in depth.
    const foreign = new Set(
      heldCerts
        .filter(({ cert }) => cert.userId !== userId || cert.serverName !== serverName)
        .map(({ cert }) => cert.deviceId),
    );
    const conflicts = new Set(
      result.certs.map(({ cert }) => cert.deviceId).filter((id) => foreign.has(id)),
    );
    if (conflicts.size) {
      result.certs = result.certs.filter(({ cert }) => !conflicts.has(cert.deviceId));
      result.warnings = result.warnings.filter(
        (w) => w.code !== 'W8' || !conflicts.has(w.deviceId),
      );
      // The merged list includes held devices and has lost the original wire indices.
      const { devices } = z.object({ devices: z.array(z.unknown()) }).parse(raw);
      const rejected = new Set(
        result.rejected.filter((r) => r.kind === 'certificate').map((r) => r.index),
      );
      devices.forEach((item, index) => {
        if (rejected.has(index)) return;
        const { object } = SignedDeviceCert.parse(item);
        if (conflicts.has(object.deviceId))
          result.rejected.push({ kind: 'certificate', index, reason: 'device_conflict' });
      });
    }
    if (result.certs.length) await context.certificates.save(result.certs);
    result.warnings.forEach(warn);
    return result;
  }
  async function beginPull(spaceId: string, store: LocalStore) {
    const spaceKind = await kindOf(spaceId);
    const raw = await optional(route('spaces.members'), { spaceId });
    const serverMembers = raw?.members.map(({ userId }) => ({ userId, serverName }));
    const users = new Set([ownUser.userId]);
    function learn(record: RecordEnvelope) {
      if (record.spaceId !== spaceId) return;
      for (const user of epochMemberHints(record))
        if (users.size < MAX_PULL_LIMIT && user.serverName === serverName) users.add(user.userId);
    }
    const data = await store.read(spaceId);
    for (const item of [...data.winners.values(), ...data.deferred, ...data.evidence])
      if ('record' in item) learn(item.record);
    const listed = serverMembers?.slice(0, MAX_PULL_LIMIT).map((m) => m.userId) ?? [];
    const fetched = new Map<string, Promise<void>>();
    const known = new Map<string, AuthorContext>();
    const lookup: AuthorLookup = {
      held: async (deviceId) => known.get(deviceId),
      async fetch(deviceId) {
        for (const id of [...users, ...listed]) {
          let pending = fetched.get(id);
          if (!pending) {
            if (fetched.size >= MAX_PULL_LIMIT) break;
            pending = directory(id).then(({ certs, revocations }) => {
              for (const { cert, certSig, umkPub } of certs) {
                const author = { userId: id, serverName, umkPub, trust: 'pinned' as const };
                if (!known.has(cert.deviceId))
                  known.set(cert.deviceId, { author, cert, certSig, revocation: revocations });
              }
            });
            fetched.set(id, pending);
          }
          await pending;
          if (known.has(deviceId)) return known.get(deviceId);
        }
        return undefined;
      },
    };
    async function pull(
      query: { since: number; limit: number } | { before: number; limit: number },
    ) {
      const id = spaceKind === 'chat' ? 'messages.pull' : 'sync.pull';
      const page = decodePage(await call(endpoint(id), { params: { spaceId }, query }), spaceId, {
        maxPullPage: query.limit,
      });
      for (const entry of page.entries) if (entry.kind === 'row') learn(entry.record);
      return page;
    }
    return { pull, spaceKind, lookup, serverMembers };
  }
  async function kindOf(spaceId: string) {
    const kind = await trust.spaceKind(spaceId);
    if (!kind) throw new RequestError('spaces.list', 'invalid_request');
    return kind;
  }
  async function push(
    spaceId: string,
    copies: Parameters<typeof encodeBatch>[0],
    parentSpaceId?: string,
  ) {
    const kind = await kindOf(spaceId);
    const id = kind === 'chat' ? 'messages.push' : 'sync.push';
    const body = encodeBatch(copies, spaceId);
    try {
      const query = { kind, parentSpaceId };
      const response = await call(endpoint(id), { params: { spaceId }, query, body });
      return { spaceId, request: body, response };
    } catch (error) {
      if (
        error instanceof RequestError &&
        error.endpointId === id &&
        error.failure === 'invalid_response'
      )
        for (const { recordId } of body.records) warn({ code: 'W12', spaceId, recordId });
      throw error;
    }
  }
  return { list, beginPull, directory, push };
}
