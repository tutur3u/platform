import type { Store } from '../store.ts';
import type { AppKind, Row } from './app.ts';
import { noteFiles } from './kinds.ts';

const each = (kinds: readonly AppKind[]): string =>
  kinds
    .map(
      ({ table }, at) =>
        // With a clock that was set back, a newer one still counts as newer.
        `SELECT ${at} AS place, entry, version,
         max(saved_at) OVER (PARTITION BY entry ORDER BY version) AS saved_at,
         octet_length(title) + octet_length(content) AS bytes FROM ${table}_versions`
    )
    .join(' UNION ALL ');

/** What the earlier versions of these kinds take. */
export const versionBytes = (
  store: Store,
  kinds: readonly AppKind[]
): number =>
  kinds.length === 0
    ? 0
    : (store.db
        .prepare(`SELECT coalesce(sum(bytes), 0) FROM (${each(kinds)})`)
        .pluck()
        .get() as number);

/** Lets the oldest go until the others take no more than this. */
export function trimVersions(
  store: Store,
  kinds: readonly AppKind[],
  most: number
): void {
  if (versionBytes(store, kinds) <= most) return;
  const rows = store.db
    .prepare(
      `${each(kinds)} ORDER BY saved_at DESC, place, entry, version DESC`
    )
    .all() as {
    place: number;
    entry: string;
    version: number;
    bytes: number;
  }[];
  const changed = new Map<string, AppKind>();
  let kept = 0;
  for (const { place, entry, version, bytes } of rows) {
    kept += bytes;
    const kind = kinds[place];
    if (kept <= most || !kind) continue;
    store.db
      .prepare(
        `DELETE FROM ${kind.table}_versions WHERE entry = ? AND version = ?`
      )
      .run(entry, version);
    changed.set(`${place} ${entry}`, kind);
  }
  // A picture that only an earlier version showed isn't needed any more.
  for (const [key, kind] of changed) {
    const id = key.slice(key.indexOf(' ') + 1);
    const row = store.db
      .prepare(`SELECT * FROM ${kind.table} WHERE id = ?`)
      .get(id) as Row | undefined;
    if (row) noteFiles(store, kind, row);
  }
}
