export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type StoredValue = Uint8Array | CryptoKey | JsonValue;

export type Guard = readonly [key: string, expected: string];

// A random id per store lifetime: wipe() removes it and no later open() can bring it back.
export const GENERATION = 'generation';

export interface KeyValueStore {
  get<T extends StoredValue = StoredValue>(key: string): Promise<T | undefined>;
  put(key: string, value: StoredValue): Promise<void>;
  putIfAbsent(key: string, value: StoredValue): Promise<boolean>;
  replace(
    key: string,
    value: StoredValue,
    matches: (current: StoredValue | undefined) => boolean,
  ): Promise<boolean>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  /** Writes every record at once, only while `absent` has no record and the guard matches. */
  putAllIfAbsent(
    absent: string,
    records: Record<string, StoredValue>,
    guard?: Guard,
  ): Promise<boolean>;
  /** Clears the store only while the guard matches. */
  clearIf(guard: Guard): Promise<boolean>;
  updateIf(
    guard: Guard,
    checks: Record<string, (current: StoredValue | undefined) => unknown>,
    records: Record<string, StoredValue>,
    remove?: readonly string[],
  ): Promise<boolean>;
}

export class KeyStoreUnavailableError extends Error {
  readonly code = 'KEYSTORE_UNAVAILABLE';

  constructor(cause: unknown) {
    super('Cannot open IndexedDB key store', { cause });
    this.name = 'KeyStoreUnavailableError';
  }
}

export class ExtractableKeyError extends Error {
  readonly code = 'KEYSTORE_EXTRACTABLE_KEY';
  override name = 'ExtractableKeyError';
}

function assertJson(value: unknown, seen = new Set<object>()): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  const proto = Object.getPrototypeOf(value) as object | null;
  // Map, Set, Blob and the like could hide bytes or keys from this walk.
  if (!Array.isArray(value) && proto !== null && Object.getPrototypeOf(proto) !== null) {
    throw new TypeError('Only Uint8Array bytes, a CryptoKey or plain JSON can be stored');
  }
  seen.add(value);
  for (const item of Object.values(value)) assertJson(item, seen);
}

export function toStorable(value: StoredValue): StoredValue {
  // A clone of a view carries its whole backing buffer, so copy the viewed bytes first.
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (!(value instanceof CryptoKey)) assertJson(value);
  else if (value.extractable && value.type !== 'public') {
    throw new ExtractableKeyError('Refusing to store an extractable secret or private key');
  }
  return value;
}

export function snapshotRecords(records: Record<string, StoredValue>) {
  return structuredClone(
    Object.entries(records).map(([key, value]) => [key, toStorable(value)] as const),
  );
}

function openDatabase(dbName: string, storeName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Database upgrade blocked'));
    };
    request.onerror = () => {
      reject(request.error ?? new Error('Open failed'));
    };
    request.onupgradeneeded = () => {
      if (blocked) request.transaction?.abort();
      else request.result.createObjectStore(storeName);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked || !db.objectStoreNames.contains(storeName)) {
        db.close();
        reject(new Error('Object store unavailable'));
        return;
      }
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
  });
}

export async function openIdbStore({
  dbName,
  storeName = 'keys',
}: {
  dbName: string;
  storeName?: string;
}): Promise<KeyValueStore & { close(): void }> {
  const db = await openDatabase(dbName, storeName).catch((cause: unknown) => {
    throw new KeyStoreUnavailableError(cause);
  });

  function transact<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore, abort: (reason: Error) => void) => () => T,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(
        storeName,
        mode,
        mode === 'readwrite' ? { durability: 'strict' } : undefined,
      );
      let aborted: { reason: Error } | undefined;
      tx.onabort = () => {
        reject(aborted ? aborted.reason : (tx.error ?? new Error('Transaction aborted')));
      };
      const result = run(tx.objectStore(storeName), (reason) => {
        aborted = { reason };
        tx.abort();
      });
      tx.oncomplete = () => {
        resolve(result());
      };
    });
  }

  function write(run: (store: IDBObjectStore) => void) {
    return transact('readwrite', (store) => {
      run(store);
      return () => undefined;
    });
  }

  // The check and the write share one transaction, so no other connection can act in between.
  function writeIf(
    check: (store: IDBObjectStore) => [IDBRequest, () => boolean],
    run: (store: IDBObjectStore) => void,
  ) {
    return transact('readwrite', (store, abort) => {
      let written = false;
      const [request, holds] = check(store);
      request.onsuccess = () => {
        try {
          if (!holds()) return;
          run(store);
          written = true;
        } catch (error) {
          abort(error as Error);
        }
      };
      return () => written;
    });
  }

  return {
    get<T extends StoredValue>(key: string) {
      return transact('readonly', (store) => {
        const request = store.get(key);
        return () => request.result as T | undefined;
      });
    },
    put: (key, value) => write((store) => store.put(toStorable(value), key)),
    putIfAbsent: (key, value) =>
      transact('readwrite', (store) => {
        let duplicate = false;
        const request = store.add(toStorable(value), key);
        request.onerror = (event) => {
          if (request.error?.name === 'ConstraintError') {
            duplicate = true;
            event.preventDefault();
          }
        };
        return () => !duplicate;
      }),
    async replace(key, value, matches) {
      // Snapshot now: the write happens later, after the read.
      const next = structuredClone(toStorable(value));
      return transact('readwrite', (store, abort) => {
        let replaced = false;
        const request = store.get(key);
        request.onsuccess = () => {
          // An exception escaping this handler would surface as a generic AbortError.
          try {
            const verdict: unknown = matches(request.result as StoredValue | undefined);
            if (verdict !== true) return;
            store.put(next, key);
            replaced = true;
          } catch (error) {
            abort(error as Error);
          }
        };
        return () => replaced;
      });
    },
    delete: (key) => write((store) => store.delete(key)),
    clear: () => write((store) => store.clear()),
    async putAllIfAbsent(absent, records, guard) {
      const next = snapshotRecords(records);
      return writeIf(
        (store) => {
          const current = guard && store.get(guard[0]);
          const taken = store.count(absent);
          return [taken, () => taken.result === 0 && current?.result === guard?.[1]];
        },
        (store) => {
          for (const [key, value] of next) store.put(value, key);
        },
      );
    },
    clearIf: ([key, expected]) =>
      writeIf(
        (store) => {
          const current = store.get(key);
          return [current, () => current.result === expected];
        },
        (store) => store.clear(),
      ),
    async updateIf([key, expected], checks, records, remove = []) {
      const next = snapshotRecords(records);
      const deletions = [...remove];
      return writeIf(
        (store) => {
          const reads = Object.entries(checks).map(([name, match]) => ({
            request: store.get(name),
            match,
          }));
          const generation = store.get(key);
          return [
            generation,
            () =>
              generation.result === expected &&
              reads.every(
                ({ request, match }) => match(request.result as StoredValue | undefined) === true,
              ),
          ];
        },
        (store) => {
          for (const name of deletions) store.delete(name);
          for (const [name, value] of next) store.put(value, name);
        },
      );
    },
    close: () => {
      db.close();
    },
  };
}
