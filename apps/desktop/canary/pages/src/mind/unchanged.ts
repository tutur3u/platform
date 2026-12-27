import type { Store } from '../db/store';

/** Can hold words of records, so erasing one empties it at once. */
export const kept = new WeakMap<Store['db'], { version: string; values: Map<string, unknown> }>();

/**
 * What `read` found, kept until anything in the database changes, in this process or another.
 * `read` must depend on the database alone, and the answer is shared, so nobody may change it.
 */
export function whileUnchanged<T>({ db }: Store, key: string, read: () => T): T {
  // An open transaction can still be undone, and the count of changes does not go back with it.
  if (db.inTransaction) return read();
  const version = JSON.stringify([db.query('PRAGMA data_version').get(), db.query('SELECT total_changes()').get()]);
  let now = kept.get(db);
  if (now?.version !== version) kept.set(db, now = { version, values: new Map() });
  if (!now.values.has(key)) now.values.set(key, read());
  return now.values.get(key) as T;
}
