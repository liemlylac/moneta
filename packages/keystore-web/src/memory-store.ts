import { toStorable, type KeyValueStore, type StoredValue } from './idb-store';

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
  };
}
