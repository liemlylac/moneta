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
import { ingestPersonal, mergeDirectory, type AdmittedCert, type DirectoryContext, type Rejection } from './directory.js';
import { needsFullResync } from './maintenance.js';
import { createProjector, ViewError, type DerivedStore } from './projection.js';
import { createRebuilder } from './rebuild.js';

type Begin = ReturnType<typeof createRemoteSync>['beginPull'];
type Peer = Awaited<ReturnType<Begin>>;
type Page = Awaited<ReturnType<Peer['pull']>>;
type Options = Pick<ApplyInput,'store'|'self'|'ownDevices'|'uekSecret'|'knownKeys'|'trustedUmks'|'spaceId'> & {
  views: DerivedStore;
  trust: TrustStore;
  certificates: { read(): Promise<AdmittedCert[]>; save(cert: AdmittedCert): Promise<void> };
  openEvidence: DirectoryContext['openEvidence'];
  begin(context: DirectoryContext): ReturnType<Begin>;
  now(): number;
  progress(event: ProgressEvent): void;
  warn(warning: ClientWarning): void;
  rejected(reason: Rejection): void;
  before?: number;
};

function advances({entries,nextSeq,hasMore}: Page, start:number, backwards:boolean) {
  if (!entries.length) return !hasMore && (nextSeq === start || (backwards && nextSeq === 0));
  let last = start;
  for (const {hints:{seq}} of entries) {
    if (seq === null) continue;
    if (backwards ? seq >= last : seq <= last) return false;
    last = seq;
  }
  if (entries.at(-1)?.hints.seq !== null) return last === nextSeq;
  return backwards ? nextSeq > 0 && nextSeq < last : nextSeq > last;
}

async function receive(peer:Peer,start:number,backwards:boolean) {
  const query = backwards ? MessagesPullQuery.parse({before:start,limit:50}) :
    SyncPullQuery.parse({since:start,limit:MAX_PULL_LIMIT});
  for(let attempt=0;attempt<2;attempt++){
    try {
      const page = await peer.pull(query);
      if(advances(page,start,backwards)) return page;
    } catch(error){
      if(!(error instanceof z.ZodError || error instanceof RangeError ||
        (error instanceof RequestError && error.failure==='invalid_response'))) throw error;
    }
  }
  return undefined;
}

async function ingest(o:Options,result:ApplyResult){
  const records = [...result.judged.values()].flat().sort((a,b)=>a.seq-b.seq)
    .map(({record,inner})=>({copy:record,payload:inner.payload}));
  const {rejected}=await ingestPersonal(o.trust,o.self,records,o.openEvidence);
  rejected.forEach(o.rejected);
}

// One invocation per space. The session serializes pulls for an account, personal first.
export async function pullLoop(o:Options) {
  const {spaceId,store,views,trust,self,openEvidence,certificates,progress,warn}=o;
  const initial=await store.read(spaceId);
  const heldCerts=await certificates.read();
  const context={ownUser:self,openEvidence,heldCerts};
  const peer=await o.begin(context);
  const {spaceKind,serverMembers}=peer;
  const cache=new Map<string,Awaited<ReturnType<AuthorLookup['held']>>>();
  const lookup: AuthorLookup={
    async held(id){
      if(cache.has(id)) return cache.get(id);
      const held=heldCerts.find(c=>c.cert.deviceId===id);
      if(!held) return undefined;
      const {cert,certSig,umkPub}=held;
      const {userId,serverName}=cert;
      const {revocations}=await mergeDirectory(trust,context,{userId,serverName},undefined);
      const author={userId,serverName,umkPub,trust:'pinned' as const};
      const ctx={cert,certSig,author,revocation:revocations};
      cache.set(id,ctx);
      return ctx;
    },
    async fetch(id){
      const ctx=await peer.lookup.held(id) ?? await peer.lookup.fetch(id);
      if(ctx){
        await certificates.save({cert:ctx.cert,certSig:ctx.certSig,umkPub:ctx.author.umkPub});
        cache.set(id,ctx);
      }
      return ctx;
    },
  };
  const options=()=>({...o,spaceKind,lookup,serverMembers,now:o.now()});
  const rebuild=createRebuilder(views,options);
  const project=createProjector(store,views);
  const personal=spaceKind==='personal';
  if(initial.revision){
    if(personal && initial.syncedAt!==null){
      const held=await applyEntries({...options(),entries:[],fullResync:false});
      await ingest(o,held);
      cache.clear();
    }
    if((await views.read(spaceId))?.revision!==(await store.read(spaceId)).revision) await rebuild(spaceId);
  }
  progress({type:'reset',spaceId});
  progress({type:'start',spaceId});
  let cursor=initial.cursor;
  let full=needsFullResync(cursor,initial.syncedAt,o.now());
  const chat=spaceKind==='chat';
  let before=chat ? o.before ?? (!cursor ? Number.MAX_SAFE_INTEGER : undefined) : undefined;
  let older:number|undefined;
  for(;;){
    let since=full ? 0 : cursor;
    for(let pages=0;pages<10000;pages++){
      const backwards=before!==undefined;
      const page=await receive(peer,before??since,backwards);
      if(!page) break;
      const {entries,nextSeq,hasMore}=page;
      const count=entries.length;
      progress({type:'received',spaceId,count});
      const end=!backwards&&!hasMore;
      if(backwards){
        older=hasMore?nextSeq:undefined;
        // The backward continuation is never the forward high-water mark.
        since=cursor || entries[0]?.hints.seq || 0;
        before=undefined;
      }else since=nextSeq;
      cursor=Math.max(cursor,since);
      const now=o.now();
      let revision=0;
      // Stamp freshness in the same transaction. An interrupted full pass must restart at zero.
      const mirror:LocalStore={
        read:id=>store.read(id),subscribe:fn=>store.subscribe(fn),
        transact:(id,fn,expected)=>store.transact(id,draft=>{
          revision=draft.revision+1;
          draft.syncedAt=end?now:null;
          return fn(draft);
        },expected),
      };
      const result=await applyEntries({...options(),store:mirror,entries,cursor,now,fullResync:full&&end});
      progress({type:'checked',spaceId,count});
      result.warnings.forEach(warn);
      if(personal&&end) await ingest(o,result);
      const {judged,replay}=result;
      const tip=replay.history.get(Math.max(...replay.history.keys()));
      try{
        await project(spaceId,{revision,judged,changes:[],members:[...(tip?.state.members.values()??[])]});
      }catch(error){
        if(!(error instanceof ViewError)||error.code==='key_mismatch') throw error;
        await rebuild(spaceId);
      }
      if(!end) continue;
      if(!full && result.incomplete && !older) break;
      progress({type:'complete',spaceId});
      return {complete:!result.incomplete,before:older};
    }
    if(full) {
      warn({code:'W5',spaceId,deviceIds:[],recordIds:[],badgeOnly:false,stubOnTop:false});
      return {complete:false,before:older};
    }
    full=true;
    before=undefined;
  }
}
