import { checkChainLink, keyringHeadOf, RecordError } from '@moneta/crypto';
import type { ChainLink } from '@moneta/crypto';

export interface ChainConflict {
  deviceId: string;
  held: ChainLink;
  offending: ChainLink;
}

export interface LinkIndex {
  // deviceId → devSeq → the first copy held there. A hole is left to integrity accounting.
  links: ReadonlyMap<string, ReadonlyMap<number, ChainLink>>;
  conflicts: ChainConflict[];
}

function follows(prev: ChainLink, next: ChainLink): boolean {
  try {
    checkChainLink(prev, next);
    return true;
  } catch (error) {
    if (error instanceof RecordError && error.code === 'equivocation') return false;
    throw error;
  }
}

// crypto-spec § Integrity rule 3. `links` are authenticated, the earliest trusted first: on a
// conflict the earlier copy stays and the later one is offending.
export function indexLinks(spaceId: string, links: readonly ChainLink[]): LinkIndex {
  const devices = new Map<string, Map<number, ChainLink>>();
  const conflicts: ChainConflict[] = [];
  const judged = new Set<string>();

  for (const link of links) {
    if (link.spaceId !== spaceId) throw new RecordError('malformed');
    // record_hash covers every signed field, so a row and its stub are one copy.
    const { hash } = keyringHeadOf(link);
    if (judged.has(hash)) continue;
    judged.add(hash);

    const chain = devices.get(link.authorDeviceId) ?? new Map<number, ChainLink>();
    devices.set(link.authorDeviceId, chain);
    const previous = chain.get(link.devSeq - 1);
    const next = chain.get(link.devSeq + 1);
    const held =
      chain.get(link.devSeq) ??
      (previous && !follows(previous, link) ? previous : undefined) ??
      (next && !follows(link, next) ? next : undefined);
    if (held) conflicts.push({ deviceId: link.authorDeviceId, held, offending: link });
    else chain.set(link.devSeq, link);
  }
  return { links: devices, conflicts };
}
