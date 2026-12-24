import type { Database } from 'bun:sqlite';
import type { LiveRead } from './live-reads';
import type { FileState } from './types';

/**
 * Files nobody has to read: programs leave them behind, or they are empty. They are no part of what was left out. This is
 * worked out when it is shown and never stored, so it also holds for sources from before. Unsure means: not in here.
 */
export type Unneeded = 'mind_technical' | 'mind_empty';

/** The ends of names that programs give to their own locks, copies in work and marks. */
const ENDS = ['lock', 'lck', 'tmp', 'temp', 'swp', 'swo', 'pid', 'crdownload', 'origin'];
const NAMES = ['thumbs.db', 'ehthumbs.db', 'desktop.ini', 'icon\r'];

export const technical = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return NAMES.includes(name) || ENDS.some((end) => name.endsWith(`.${end}`));
};

export const unneededAs = ({ path, size }: { path: string; size: number }): Unneeded | null => size === 0 ? 'mind_empty' : technical(path) ? 'mind_technical' : null;

/**
 * Only files that never became a record: what happened to one that did has to be seen, also when nothing is left in it. One
 * whose name may say that it holds keys has rules of its own, and so have one in which a key was found and code that waits for a yes.
 */
const WITHOUT_RECORD = "state IN ('failed', 'skipped') AND record_id IS NULL AND coalesce(reason, '') NOT IN ('mind_deleted', 'mind_secret', 'mind_code', 'data_code_key')";
const quoted = (value: string) => `'${value}'`;
/** The rows of `mind_files` that are such a file. */
const MAY_BE_UNNEEDED = `${WITHOUT_RECORD} AND (size = 0 OR ${ENDS.map((end) => `lower(path) GLOB ${quoted(`*.${end}`)}`).join(' OR ')} OR ${NAMES.map((name) => `'/' || lower(path) GLOB ${quoted(`*/${name}`)}`).join(' OR ')})`;
/** The same for a query over all sources. What a person added by hand was picked on purpose. */
export const UNNEEDED_ROW = `(${MAY_BE_UNNEEDED} AND source_id NOT IN (SELECT id FROM mind_sources WHERE kind = 'upload'))`;

/**
 * The files of a source that nobody has to read, with the reason. `open` is the one that is read right now. `state`: what is
 * stored for one that Lumen went through. Null while it waits, and nobody has to wait for it.
 */
export function unneededIn(db: Database, id: string, live: LiveRead | undefined, open: string | null): ReadonlyMap<string, { why: Unneeded; state: FileState | null }> {
  const rows = db.query(`SELECT path, size, state FROM mind_files WHERE source_id = ? AND path IS NOT ? AND ${UNNEEDED_ROW}`).all(id, open) as { path: string; size: number; state: FileState }[];
  const found = new Map<string, { why: Unneeded; state: FileState | null }>();
  for (const { path, size, state } of rows) {
    // It may have changed since, and is to be read again.
    const why = live?.pending.has(path) ? live.aside.get(path) : unneededAs({ path, size });
    if (why) found.set(path, { why, state });
  }
  // Also the one that is read right now: nobody waits for it, and its row says nothing yet.
  for (const [path, why] of live?.aside ?? []) if (!found.has(path)) found.set(path, { why, state: null });
  return found;
}

/** Files of the last look and those of them still to read, both without the ones nobody has to read. Null before there is a look. */
export function toRead(live: LiveRead | undefined, unneeded: number) {
  if (!live?.looked) return null;
  const left = live.pending.size - live.aside.size;
  return { files: Math.max(left, live.look.files - live.look.over - unneeded), left };
}
