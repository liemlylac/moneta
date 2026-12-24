import type { EmailHash, ObjectId, UserId, Username } from '../keys.js';

type LookupKey = ['username', Username] | ['email_hash', EmailHash] | ['object_id', ObjectId];

export interface Lookups {
  insertIfAbsent(...entry: [...LookupKey, userId: UserId]): Promise<void>;
  get(...key: LookupKey): Promise<UserId | undefined>;
  // releasedUntil is an absolute Unix timestamp in milliseconds.
  delete(
    ...release:
      | [kind: 'username', value: Username, expectedUserId: UserId, releasedUntil: number]
      | [kind: 'email_hash', value: EmailHash, expectedUserId: UserId]
  ): Promise<void>;
}
