export class StorageRefused extends Error {}

/** A caller may retain a Store across turns. Check each synchronous operation
 * at entry, without rescanning the directory for each row of an import. */
export function guardedStore<T extends object>(
  store: T,
  check?: () => void
): T {
  if (!check) return store;
  return new Proxy(store, {
    get(target, key) {
      check();
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        check();
        return Reflect.apply(value, target, args);
      };
    },
  });
}
