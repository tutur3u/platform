import type { Store } from '../db/store';
import type { ReadState } from './live-reads';
import { askedCode } from './source-code';
import type { Sources } from './sources';
import type { FileState, SourceKind } from './types';

/** How far Lumen is with one source, for a page that shows several. */
export interface SourceReading {
  id: string;
  name: string;
  state: ReadState;
  /** What the look found so far, or null before there is one. */
  folders: number | null;
  files: number | null;
  /** Files still to read. Null until the look is complete. */
  left: number | null;
  current: string | null;
  /** Files with code in one that was just added, while the person has not said whether they are read. */
  code: number;
}
export interface Reading { sources: SourceReading[]; /** Files of all sources together that could not be read, and folders that could not be opened. */ unread: number }

export interface UnreadSource {
  id: string; name: string; path: string; kind: SourceKind;
  /** Why the source as a whole could not be read. */
  error: string | null;
  /** Files over the limit. They are only counted, so they have no names here. */
  over: number;
  files: { path: string; state: FileState; reason: string }[];
}

/** A record the person deleted stays deleted, and code waits until they ask for it. Those are no files that could not be read. */
export const UNREAD = "state IN ('failed', 'skipped') AND coalesce(reason, '') NOT IN ('mind_deleted', 'mind_code')";
/** The sources files are added to by hand keep each of them in a folder of its own, so two can have one name. */
const byHand = (path: string) => path.replace(/^[0-9a-f-]{36}\//, '');

/** The files of a source of which nobody says that they could not be read: they wait to be read again, are being read, or nobody has to read them. */
export function unsettled(sources: Sources, id: string): ReadonlySet<string> {
  const pending = sources.live.get(id)?.pending ?? new Set<string>();
  const { open } = sources;
  return new Set([...pending, ...sources.unneeded(id).keys(), ...(open?.id === id ? [open.path] : [])]);
}

/** Files that could not be read, and folders that could not be opened. A file that waits to be read again is not among them. */
function unreadCount(store: Store, sources: Sources) {
  let { n } = store.db.query(`SELECT count(*) AS n FROM mind_files WHERE ${UNREAD}`).get() as { n: number };
  for (const { id } of sources.list()) {
    n += sources.live.get(id)?.look.locked.length ?? 0;
    const waiting = unsettled(sources, id);
    if (waiting.size) n -= (store.db.query(`SELECT count(*) AS n FROM mind_files WHERE source_id = ? AND ${UNREAD} AND path IN (SELECT value FROM json_each(?))`).get(id, JSON.stringify([...waiting])) as { n: number }).n;
  }
  return n;
}

/** Of all files Lumen was given: how many it read, and how many it could not. */
export const filesRead = (store: Store, sources: Sources) => ({
  read: (store.db.query("SELECT count(*) AS n FROM mind_files WHERE state = 'done'").get() as { n: number }).n, unread: unreadCount(store, sources),
});

export function readingOf(store: Store, sources: Sources): Reading {
  const connected = sources.list().map(({ id, name, scannedAt, paused }): SourceReading => {
    const live = sources.live.get(id);
    const seen = live && (live.looked || live.state === 'looking') ? live.look : null;
    const counted = sources.toRead(id);
    return {
      id, name, state: live?.state ?? (scannedAt === null && !paused ? 'waiting' : 'idle'),
      folders: seen?.folders ?? null, files: counted?.files ?? (seen ? seen.files - seen.over : null), left: counted?.left ?? null, current: live?.current ?? null,
      code: paused ? 0 : askedCode(store, id, live?.pending),
    };
  });
  return { sources: connected, unread: unreadCount(store, sources) };
}

/** Every file that could not be read, source by source, with the reason. Sources without one are left out. */
export function unreadOf(store: Store, sources: Sources): UnreadSource[] {
  const rows = store.db.query(`SELECT source_id AS source, path, state, coalesce(reason, 'data_file_invalid') AS reason FROM mind_files WHERE ${UNREAD} ORDER BY path`)
    .all() as { source: string; path: string; state: FileState; reason: string }[];
  const files = Map.groupBy(rows, (row) => row.source);
  const connected = sources.list();
  const added = store.db.query("SELECT id, name, path, kind FROM mind_sources WHERE kind = 'upload'").all() as Pick<UnreadSource, 'id' | 'name' | 'path' | 'kind'>[];
  return [...connected, ...added.map((source) => ({ ...source, error: null }))].map(({ id, name, path, kind, error }) => {
    const live = sources.live.get(id);
    const waiting = unsettled(sources, id);
    return {
      id, name, path, kind, error: error === 'mind_truncated' ? null : error, over: live?.look.over ?? 0,
      files: [
        ...(live?.look.locked ?? []).map((folder) => ({ path: `${folder}/`, state: 'failed' as const, reason: 'mind_no_access' })),
        ...(files.get(id) ?? []).filter((row) => !waiting.has(row.path)).map(({ path, state, reason }) => ({ path: kind === 'upload' ? byHand(path) : path, state, reason })),
      ],
    };
  }).filter((source) => source.files.length || source.error || source.over);
}
