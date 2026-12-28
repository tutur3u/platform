import type { LinkedRecord } from '../db/links';
import type { Store } from '../db/store';
import { plainText } from '../domain/same-text';
import { LumenError } from '../errors';
import { linksOf } from './connections';
import { type FileKind, type ImportState, kindOf, NO_FOLDER } from './import-states';
import type { ReadState } from './live-reads';
import type { CameBack, Undone } from './put-back';
import { type ReadShare, shareOf } from './read-share';
import { Allowed, SECRET, secretName } from './secret-files';
import type { Sources } from './sources';
import type { FileState, Source } from './types';

/** What the page of one folder or zip shows. Every number is counted, and null stands for one Lumen does not know now. */
export interface ImportReport {
  source: Source;
  state: ReadState;
  /** The source that is read before this one, while it waits. */
  after: string | null;
  look: {
    /** False while the first look is under way, so its numbers still grow. */
    complete: boolean;
    folders: number; files: number; over: number;
    own: Passed; locked: Passed; deep: Passed; twice: Passed;
    hidden: number; links: number;
  } | null;
  current: string | null;
  perMinute: number | null;
  /** When a pass that read files ended, in this run of Lumen. */
  readAt: number | null;
  /** Files by what became of them. While `waiting` is known, all but `missing` add up to the files found, without those over the limit. */
  files: Record<FileState, number> & { cut: number; waiting: number | null };
  reasons: { state: 'skipped' | 'failed'; reason: string; n: number }[];
  /** Files that became a record before, and stay closed now because of their name. */
  closed: number;
  /** The first folders inside, those with the most files first, and '.' for files in none. While `waiting` is null, one of which nothing was read is not among them. */
  folders: { name: string; done: number; skipped: number; failed: number; waiting: number | null }[];
  /** Live records made from it. */
  records: number;
  /** Links of those records, and how many of them have one. Null while files are read, since both still change. */
  connected: { links: number; records: number } | null;
  latest: { path: string; record: LinkedRecord; topics: string }[];
  /** Set while its records are deleted together and can be put back. */
  undone: Undone | null;
  cameBack: CameBack | null;
}
/** What was passed over: how many, and the first of them. */
interface Passed { n: number; names: string[] }

export interface ImportFile { path: string; state: FileState | 'waiting'; cut: boolean; /** How much of a long file was kept. */ share?: ReadShare; reason: string | null; record: LinkedRecord | null;
  /** Its name says it may hold passwords or keys: Lumen leaves it closed, or the person let Lumen read it. */
  secret?: 'closed' | 'allowed';
  /**
   * Such a file without a record now, although Lumen may have opened it. `history`: its record was deleted and the text is
   * still in the history. `erased`: that was deleted for good. `taken`: let in and taken back, and it never had a record.
   */
  left?: 'history' | 'erased' | 'taken';
  /** It was let in when its name said more than it does now. */
  renamed?: true;
  /** The person let it in and Lumen reads it right now. Until that ends it is in no count. */
  reading?: true }
export interface ImportFiles { files: ImportFile[]; total: number; /** Where the next page starts. */ next: string | null }

/** The name of a source and its live records. */
export interface SourceRecords { name: string; ids: string[] }

const NAMES = 20;
const FOLDERS = 200;
const LATEST = 5;
const PAGE = 50;

const passed = (names: string[]): Passed => ({ n: names.length, names: names.slice(0, NAMES) });
/** Some zips write their names from the root, as in "/notes/plan.md". */
export const folderOf = (path: string) => /^\/*([^/]+)\//.exec(path)?.[1] ?? NO_FOLDER;

type Row = { path: string; state: FileState; reason: string | null; record: string | null; reading?: true };

/** Each file once: as Lumen left it, or waiting while it is still to read. */
export function filesOf(store: Store, sources: Sources, id: string) {
  const live = sources.live.get(id);
  const waiting = live?.pending ?? new Set<string>();
  // One that the person let in is read alone, so it waits in no look. Its row says that it stopped Lumen until it has been read.
  const open = sources.open?.id === id && !waiting.has(sources.open.path) ? sources.open.path : null;
  const all = (store.db.query('SELECT path, state, reason, record_id AS record FROM mind_files WHERE source_id = ?').all(id) as Row[])
    .filter((row) => !waiting.has(row.path));
  const now = all.find((row) => row.path === open);
  const reading: Row | null = now ? { ...now, ...(now.record ? { state: 'done', reason: null } : { state: 'skipped', reason: SECRET }), reading: true } : null;
  return { live, rows: now ? all.filter((row) => row !== now) : all, waiting, reading };
}

export function source(sources: Sources, id: string) {
  const found = sources.list().find((item) => item.id === id);
  if (!found) throw new LumenError('not_found', 404);
  return found;
}

/** Live records made from a source. */
export const recordsOf = (store: Store, id: string): ReadonlySet<string> => new Set((store.db.query(`SELECT DISTINCT r.id FROM mind_files f JOIN records r ON r.id = f.record_id
  JOIN collections c ON c.id = r.collection_id WHERE f.source_id = ? AND r.deleted = 0 AND c.deleted = 0`).all(id) as { id: string }[]).map((row) => row.id));

/** The same records, for a list that shows only what is about them. */
export const sourceRecords = (store: Store, sources: Sources, id: string): SourceRecords => ({ name: source(sources, id).name, ids: [...recordsOf(store, id)] });

function connectedOf(store: Store, ids: ReadonlySet<string>) {
  const { links, records } = linksOf(store, ids);
  return { links, records };
}

export function importReport(store: Store, sources: Sources, id: string, now = Date.now()): ImportReport {
  const from = source(sources, id);
  const { live, rows, waiting } = filesOf(store, sources, id);
  const state = live?.state ?? 'idle';
  const files: ImportReport['files'] = { done: 0, skipped: 0, failed: 0, missing: 0, cut: 0, waiting: live?.looked ? waiting.size : null };
  const reasons = new Map<string, ImportReport['reasons'][number]>();
  const folders = new Map<string, ImportReport['folders'][number]>();
  const folder = (path: string) => {
    const name = folderOf(path);
    let entry = folders.get(name);
    if (!entry) folders.set(name, entry = { name, done: 0, skipped: 0, failed: 0, waiting: files.waiting === null ? null : 0 });
    return entry;
  };
  const allowed = new Allowed(store, id);
  let closed = 0;
  for (const row of rows) {
    files[row.state] += 1;
    if (row.state === 'missing') continue;
    folder(row.path)[row.state] += 1;
    if (row.state === 'done') { if (shareOf(row.reason)) files.cut += 1; if (allowed.held(row.path)) closed += 1; continue; }
    const reason = row.reason ?? 'data_file_invalid';
    const key = `${row.state} ${reason}`;
    const entry = reasons.get(key) ?? { state: row.state, reason, n: 0 };
    entry.n += 1;
    reasons.set(key, entry);
  }
  if (files.waiting !== null) for (const path of waiting) { const entry = folder(path); entry.waiting = (entry.waiting ?? 0) + 1; }
  const total = (item: ImportReport['folders'][number]) => item.done + item.skipped + item.failed + (item.waiting ?? 0);
  const records = recordsOf(store, id);
  const latest = store.db.query(`SELECT f.path, r.id, coalesce(json_extract(r.data, '$.topics'), '') AS topics FROM mind_files f
    JOIN records r ON r.id = f.record_id AND r.deleted = 0 WHERE f.source_id = ? AND f.state = 'done' ORDER BY f.updated_at DESC, f.rowid DESC LIMIT ?`)
    .all(id, LATEST) as { path: string; id: string; topics: unknown }[];
  const before = state === 'waiting' ? [...sources.live].find(([other, item]) => other !== id && (item.state === 'reading' || item.state === 'looking'))?.[0] : undefined;
  const look = live && (live.looked || state === 'looking') ? live.look : null;
  return {
    source: from, state, after: before ? sources.list().find((item) => item.id === before)?.name ?? null : null,
    look: look && {
      complete: live!.looked, folders: look.folders, files: look.files, over: look.over, own: passed(look.own), locked: passed(look.locked),
      deep: passed(look.deep), twice: passed(look.twice), hidden: look.hidden, links: look.links,
    },
    current: live?.current ?? null, perMinute: live?.perMinute(now) ?? null, readAt: live?.readAt ?? null, files,
    reasons: [...reasons.values()].sort((a, b) => a.state.localeCompare(b.state) || b.n - a.n || a.reason.localeCompare(b.reason)),
    closed,
    folders: [...folders.values()].sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name)).slice(0, FOLDERS),
    records: records.size, undone: sources.returning.state(id), cameBack: sources.returning.cameBack(id), connected: state === 'reading' ? null : connectedOf(store, records),
    latest: latest.flatMap(({ path, id: record, topics }) => {
      const described = store.links.describe(record);
      return described ? [{ path, record: described, topics: String(topics) }] : [];
    }),
  };
}

export interface FileQuery { state?: ImportState; reason?: string; folder?: string; kind?: FileKind; q?: string; after?: string }

/** The files behind a number, by path, a page at a time. */
export function importFiles(store: Store, sources: Sources, id: string, query: FileQuery): ImportFiles {
  source(sources, id);
  const { rows, waiting, reading } = filesOf(store, sources, id);
  const words = plainText(query.q?.trim() ?? '');
  const allowed = new Allowed(store, id);
  const all = [
    ...[...rows, ...(reading && !query.state && !query.reason ? [reading] : [])].map((row) => {
      const share = row.state === 'done' ? shareOf(row.reason) : null;
      return { path: row.path, state: row.state as ImportFile['state'], cut: Boolean(share), ...(share ? { share } : {}), reason: row.reason, record: row.record, ...(row.reading && { reading: row.reading }) };
    }),
    ...[...waiting].map((path) => ({ path, state: 'waiting' as const, cut: false, reason: null, record: null })),
  ].filter((file) => (!query.state || (query.state === 'cut' ? file.cut : file.state === query.state))
    && (!query.reason || file.reason === query.reason || (query.reason === SECRET && file.state === 'done' && allowed.held(file.path))) && (!query.folder || (file.state !== 'missing' && folderOf(file.path) === query.folder))
    && (!query.kind || (file.state !== 'missing' && kindOf(file.path) === query.kind))
    && (!words || plainText(file.path).includes(words)))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const { after } = query;
  const from = after === undefined ? 0 : all.findIndex((file) => file.path > after);
  const page = from < 0 ? [] : all.slice(from, from + PAGE);
  const stored = store.db.query('SELECT 1 FROM records WHERE id = ?');
  return {
    files: page.map((file) => {
      const record = file.record ? store.links.describe(file.record) : null;
      const named = secretName(file.path);
      if (!(named || allowed.about(file.path)) || file.state === 'missing') return { ...file, record };
      const left = record ? undefined : file.record ? stored.get(file.record) ? 'history' as const : 'erased' as const : allowed.once(file.path) ? 'taken' as const : undefined;
      return { ...file, record, secret: allowed.has(file.path) ? 'allowed' as const : 'closed' as const, ...(!named && { renamed: true as const }), ...(left && { left }) };
    }),
    total: all.length, next: from >= 0 && from + PAGE < all.length ? page.at(-1)!.path : null,
  };
}
