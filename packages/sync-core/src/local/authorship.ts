import { recordAad, RecordError, stubOf, verifyStub } from '@moneta/crypto';
import type {
  AuthorContext as CryptoAuthorContext,
  ChainLink,
  RecordEnvelope,
  RecordErrorCode,
  RevocationIndex,
  StubEnvelope,
} from '@moneta/crypto';

// Required so no caller can skip the revocation cutoff by leaving it out.
export interface AuthorContext extends CryptoAuthorContext {
  revocation: RevocationIndex;
}

export interface AuthorLookup {
  held(deviceId: string): Promise<AuthorContext | undefined>;
  fetch(deviceId: string): Promise<AuthorContext | undefined>;
}

export type Entry = RecordEnvelope | StubEnvelope;

export interface AuthenticatedEntry {
  status: 'authenticated';
  // As received: a row still needs `verifyRecord`, which checks write rights and the AEAD.
  entry: Entry;
  link: ChainLink;
  ctx: AuthorContext;
}

export type Authorship =
  AuthenticatedEntry | { status: 'rejected'; reason: RecordErrorCode | 'unknown_device' };

function rejected(error: unknown): Authorship {
  if (!(error instanceof RecordError)) throw error;
  return { status: 'rejected', reason: error.code };
}

// client-verification § Record pipeline steps 2-3; membership at the epoch is not checked here.
export async function authenticateEntry(entry: Entry, lookup: AuthorLookup): Promise<Authorship> {
  let stub: StubEnvelope;
  try {
    stub = 'ciphertext' in entry ? stubOf(entry) : entry;
    // Shape first, so a malformed id never reaches the directory.
    recordAad(stub);
  } catch (error) {
    return rejected(error);
  }

  const ctx = (await lookup.held(stub.authorDeviceId)) ?? (await lookup.fetch(stub.authorDeviceId));
  if (ctx === undefined) return { status: 'rejected', reason: 'unknown_device' };

  try {
    return { status: 'authenticated', entry, link: verifyStub(stub, ctx), ctx };
  } catch (error) {
    return rejected(error);
  }
}
