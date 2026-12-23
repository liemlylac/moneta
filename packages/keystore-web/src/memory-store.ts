import { snapshotRecords, toStorable, type KeyValueStore, type StoredValue } from './idb-store';

export function createMemoryStore(): KeyValueStore {
  const values = new Map<string, StoredValue>();
  return {
    async get<T extends StoredValue>(key: string) {
      return structuredClone(values.get(key)) as T | undefined;
    },
    async put(key, value) {
      values.set(key, structuredClone(toStorable(value)));
    },
    async putIfAbsent(key, value) {
      const copy = structuredClone(toStorable(value));
      if (values.has(key)) return false;
      values.set(key, copy);
      return true;
    },
    async replace(key, value, matches) {
      const next = structuredClone(toStorable(value));
      const verdict: unknown = matches(structuredClone(values.get(key)));
      if (verdict !== true) return false;
      values.set(key, next);
      return true;
    },
    async delete(key) {
      values.delete(key);
    },
    async clear() {
      values.clear();
    },
    async putAllIfAbsent(absent, records, guard) {
      const next = snapshotRecords(records);
      if ((guard && values.get(guard[0]) !== guard[1]) || values.has(absent)) return false;
      for (const [key, value] of next) values.set(key, value);
      return true;
    },
    async clearIf([key, expected]) {
      if (values.get(key) !== expected) return false;
      values.clear();
      return true;
    },
    async updateIf([key, expected], checks, records, remove = []) {
      const next = snapshotRecords(records);
      if (
        values.get(key) !== expected ||
        !Object.entries(checks).every(
          ([name, match]) => match(structuredClone(values.get(name))) === true,
        )
      )
        return false;
      for (const name of remove) values.delete(name);
      for (const [name, value] of next) values.set(name, value);
      return true;
    },
  };
}
