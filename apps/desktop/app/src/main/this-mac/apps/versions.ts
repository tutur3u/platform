import { NotAllowed } from '../fields.ts';
import type { Store } from '../store.ts';
import type { Row } from './app.ts';
import { changeWithin, readEntry } from './entries.ts';
import { kindNamed } from './kinds.ts';
import { keepVersion } from './shared.ts';

/** The table with the earlier versions, or null if this kind keeps none. */
function tableOf(store: Store, name: string): string | null {
  const { table, versions } = kindNamed(name);
  return versions && store.hasTable(table) ? `${table}_versions` : null;
}

/** The newest first, without their contents. */
export function versions(store: Store, kind: string, id: string): unknown[] {
  const table = tableOf(store, kind);
  return table
    ? store.db
        .prepare(
          `SELECT version, title, saved_at, written_at FROM ${table} WHERE entry = ? ORDER BY version DESC`
        )
        .all(id)
    : [];
}

type Version = {
  title: string;
  content: string;
  saved_at: number;
  written_at: number;
};

export function readVersion(
  store: Store,
  kind: string,
  id: string,
  version: number
): Version | null {
  const table = tableOf(store, kind);
  return table
    ? ((store.db
        .prepare(
          `SELECT title, content, saved_at, written_at FROM ${table} WHERE entry = ? AND version = ?`
        )
        .get(id, version) as Version | undefined) ?? null)
    : null;
}

/** Puts an earlier version back. The present one is always kept. */
export function useVersion(
  store: Store,
  kind: string,
  id: string,
  version: number
): Row {
  return store.write((at) => {
    const wanted = readVersion(store, kind, id, version);
    const now = readEntry(store, kind, id);
    if (!wanted || !now) throw new NotAllowed('version', 'not there');
    if (now.deleted_at !== null) throw new NotAllowed('id', 'in the trash');
    const { title, content } = wanted;
    keepVersion(store, kindNamed(kind), now, at, true);
    return changeWithin(store, kind, id, { title, content }, at);
  });
}
