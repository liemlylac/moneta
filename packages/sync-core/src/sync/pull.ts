import { MessagesPullQuery, SyncPullQuery, MAX_PULL_LIMIT } from '@moneta/protocol';
import { z } from 'zod';
import type { createRemoteSync } from '../client/remote-sync.js';
import { RequestError } from '../client/request.js';
import type { AuthorLookup } from '../local/authorship.js';
import type { LocalStore } from '../local/local-store.js';
import type { TrustStore } from '../local/trust-store.js';
import type { ClientWarning } from '../local/warnings.js';
import type { ProgressEvent } from '../presentation/progress.js';
import { applyEntries, type ApplyInput, type ApplyResult } from './apply-records.js';
import * as D from './directory.js';
import { needsFullResync } from './maintenance.js';
import { createProjector, ViewError, type DerivedStore } from './projection.js';
import { createRebuilder } from './rebuild.js';
type Begin = ReturnType<typeof createRemoteSync>['beginPull'];
type Peer = Awaited<ReturnType<Begin>>;
type Page = Awaited<ReturnType<Peer['pull']>>;
type Options = Pick<
  ApplyInput,
  'store' | 'self' | 'ownDevices' | 'uekSecret' | 'knownKeys' | 'trustedUmks' | 'spaceId'
> & {
  views: DerivedStore;
  trust: TrustStore;
  certificates: { read(): Promise<D.AdmittedCert[]>; save(cert: D.AdmittedCert): Promise<void> };
  openEvidence: D.DirectoryContext['openEvidence'];
  begin(context: D.DirectoryContext): ReturnType<Begin>;
  now(): number;
  progress: (event: ProgressEvent) => void;
  warn: (warning: ClientWarning) => void;
  rejected: (reason: D.Rejection) => void;
  before?: number | undefined;
};
function advances({ entries, nextSeq, hasMore }: Page, start: number, backwards: boolean) {
  if (!entries.length) return !hasMore && (nextSeq === start || (backwards && nextSeq === 0));
  let last = start;
  for (const { hints } of entries) {
    const { seq } = hints;
    if (seq === null) continue;
    if (backwards ? seq >= last : seq <= last) return false;
    last = seq;
  }
  if (entries.at(-1)?.hints.seq !== null) return last === nextSeq;
  return backwards ? nextSeq > 0 && nextSeq < last : nextSeq > last;
}
async function receive(peer: Peer, start: number, backwards: boolean) {
  const query = backwards
    ? MessagesPullQuery.parse({ before: start, limit: 50 })
    : SyncPullQuery.parse({ since: start, limit: MAX_PULL_LIMIT });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const page = await peer.pull(query);
      if (advances(page, start, backwards)) return page;
    } catch (error) {
      if (!(
        error instanceof z.ZodError ||
        error instanceof RangeError ||
        (error instanceof RequestError && error.failure === 'invalid_response')
      ))
        throw error;
    }
  }
}
async function ingest(o: Options, result: ApplyResult, end: boolean) {
  const records = [...result.judged.values()]
    .flat()
    // Each page rejudges the mirror. Defer revocations until all contacts and rotations are in.
    .filter(({ inner }) => end || inner.payload?.kind !== 'device_revocation')
    .sort((a, b) => a.seq - b.seq)
    .map(({ record, inner }) => ({ copy: record, payload: inner.payload }));
  const { rejected } = await D.ingestPersonal(o.trust, o.self, records, o.openEvidence);
  for (const reason of rejected) o.rejected(reason);
}
// One invocation per space. The session serializes pulls for an account, personal first.
export async function pullLoop(o: Options) {
  const { spaceId, store, views, trust, self, openEvidence, certificates, progress, warn } = o;
  const initial = await store.read(spaceId);
  const heldCerts = [...(await certificates.read())];
  const context = { ownUser: self, openEvidence, heldCerts };
  const spaceKind = await trust.spaceKind(spaceId);
  if (!spaceKind) throw new RequestError('spaces.list', 'invalid_request');
  const cache = new Map<string, Awaited<ReturnType<AuthorLookup['held']>>>();
  const lookup: AuthorLookup = {
    async held(id) {
      if (cache.has(id)) return cache.get(id);
      const held = heldCerts.find((c) => c.cert.deviceId === id);
      if (!held) return undefined;
      const { cert, certSig, umkPub } = held;
      const { userId, serverName } = cert;
      const user = { userId, serverName };
      const { revocations } = await D.mergeDirectory(trust, context, user, undefined);
      const author = { userId, serverName, umkPub, trust: 'pinned' as const };
      const ctx = { cert, certSig, author, revocation: revocations };
      cache.set(id, ctx);
      return ctx;
    },
    async fetch(id) {
      const ctx = (await peer.lookup.held(id)) ?? (await peer.lookup.fetch(id));
      if (ctx) {
        const admitted = { cert: ctx.cert, certSig: ctx.certSig, umkPub: ctx.author.umkPub };
        await certificates.save(admitted);
        heldCerts.push(admitted);
        cache.clear();
        return lookup.held(id);
      }
    },
  };
  const options = () => ({ ...o, spaceKind, lookup, now: o.now() });
  const rebuild = createRebuilder(views, options);
  const project = createProjector(store, views);
  const personal = spaceKind === 'personal';
  if (initial.revision) {
    if (personal) {
      const held = await applyEntries({ ...options(), entries: [], fullResync: false });
      await ingest(o, held, initial.syncedAt !== null);
      cache.clear();
    }
    if ((await views.read(spaceId))?.revision !== (await store.read(spaceId)).revision)
      await rebuild(spaceId);
  }
  // Empty replays above use held authors only.
  const peer = await o.begin(context);
  if (peer.spaceKind !== spaceKind) throw new RequestError('spaces.list', 'invalid_response');
  progress({ type: 'reset', spaceId });
  progress({ type: 'start', spaceId });
  let cursor = initial.cursor;
  let full = needsFullResync(cursor, initial.syncedAt, o.now());
  const chat = spaceKind === 'chat';
  let before =
    chat && !full ? (o.before ?? (!cursor ? Number.MAX_SAFE_INTEGER : undefined)) : undefined;
  let older: number | undefined;
  for (;;) {
    let since = full ? 0 : cursor;
    for (let pages = 0; pages < 10000; pages++) {
      const backwards = before !== undefined;
      const page = await receive(peer, before ?? since, backwards);
      if (!page) break;
      const { entries, nextSeq, hasMore } = page;
      const count = entries.length;
      progress({ type: 'received', spaceId, count });
      const end = !backwards && !hasMore;
      if (backwards) {
        older = hasMore ? nextSeq : undefined;
        // The backward continuation is never the forward high-water mark.
        since = cursor || entries[0]?.hints.seq || 0;
        before = undefined;
      } else since = nextSeq;
      cursor = Math.max(cursor, since);
      const now = o.now();
      let revision = 0;
      // Stamp freshness in the same transaction. An interrupted full pass must restart at zero.
      const mirror: LocalStore = {
        read: (id) => store.read(id),
        subscribe: (fn) => store.subscribe(fn),
        transact: (id, fn, expected) =>
          store.transact(
            id,
            (draft) => {
              revision = draft.revision + 1;
              draft.syncedAt = end ? now : full || personal ? null : draft.syncedAt;
              return fn(draft);
            },
            expected,
          ),
      };
      const serverMembers = peer.serverMembers;
      const input = { ...options(), store: mirror, entries, cursor, now, serverMembers };
      const result = await applyEntries({ ...input, fullResync: full && end });
      progress({ type: 'checked', spaceId, count });
      for (const warning of result.warnings) warn(warning);
      if (personal) {
        await ingest(o, result, end);
        cache.clear();
      }
      const { judged, replay } = result;
      const tip = replay.history.get(Math.max(...replay.history.keys()));
      try {
        const members = [...(tip?.state.members.values() ?? [])];
        await project(spaceId, { revision, judged, changes: [], members });
      } catch (error) {
        if (!(error instanceof ViewError) || error.code === 'key_mismatch') throw error;
        await rebuild(spaceId);
      }
      if (!end) continue;
      if (!full && result.incomplete && !older) break;
      progress({ type: 'complete', spaceId });
      return { complete: !result.incomplete, before: older };
    }
    if (full) {
      const gap = { deviceIds: [], recordIds: [], badgeOnly: false, stubOnTop: false };
      warn({ code: 'W5', spaceId, ...gap });
      return { complete: false, before: older };
    }
    full = true;
    before = undefined;
  }
}
