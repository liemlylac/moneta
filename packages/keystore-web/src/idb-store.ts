export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type StoredValue = Uint8Array | CryptoKey | JsonValue;

export interface KeyValueStore {
  get<T extends StoredValue = StoredValue>(key: string): Promise<T | undefined>;
  put(key: string, value: StoredValue): Promise<void>;
  putIfAbsent(key: string, value: StoredValue): Promise<boolean>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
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

export function toStorable(value: StoredValue): StoredValue {
  // A clone of a view carries its whole backing buffer, so copy the viewed bytes first.
  if (ArrayBuffer.isView(value)) return new Uint8Array(value);
  if (value instanceof CryptoKey && value.extractable && value.type !== 'public') {
    throw new ExtractableKeyError('Refusing to store an extractable secret or private key');
  }
  return value;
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
    run: (store: IDBObjectStore) => () => T,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      tx.onabort = () => {
        reject(tx.error ?? new Error('Transaction aborted'));
      };
      const result = run(tx.objectStore(storeName));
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
    delete: (key) => write((store) => store.delete(key)),
    clear: () => write((store) => store.clear()),
    close: () => {
      db.close();
    },
  };
}
