import type { LinkedRecord } from '../db/links';
import type { Store } from '../db/store';
import type { DataQuestion } from '../questions/types';
import type { ReviewService } from '../review/service';
import { UNREAD, unsettled } from './import-many';
import { type FileKind, kindOf } from './import-states';
import { IS_CUT } from './read-share';
import type { Sources } from './sources';

/** Whoever finds good questions about records. `make` is called once an import is over and its records are read. */
export interface QuestionMaker {
  about(records: ReadonlySet<string>): DataQuestion[];
  make(records: ReadonlySet<string>, signal: AbortSignal): Promise<void>;
}

/** Files that were not read for one reason. `what` is for those that need words of their own: scans without text, for one. `again`: those Lumen still knows where to find. */
export interface NotRead { reason: string; what?: 'image' | 'media' | 'scan' | 'over'; n: number; again: number }

/** What came of the imports since the person last closed the card. */
export interface ImportResult {
  /** Newest first. Files added by hand have no name together, so they are only counted. */
  sources: { id: string; name: string }[];
  byHand: number;
  read: number;
  /** Records those files became, by dataset, the most first. */
  records: { collectionId: string; n: number }[];
  /** Of the files read, those of which only the beginning was kept. */
  cut: LinkedRecord[];
  cutMore: number;
  notRead: NotRead[];
  /** Connections of these records made since, and those that wait for a yes. */
  linked: number;
  suggested: number;
  questions: DataQuestion[];
  /** Nothing follows by itself any more. */
  over: boolean;
}

const STATE = 'mind.import';
/** An import of an older version is still worth a card when it is this fresh. */
const FRESH = 3 * 86_400_000;
const CUT_SHOWN = 3;
const QUESTIONS = 5;
/** One file added by hand is said where it is added. */
const SEVERAL = 2;

/** Times, counts and ids only. `since`: when the card was last closed. The rest is what `AfterImport` still has to do: about everything imported after `from`. */
export interface ImportState { since: number; from?: number; left?: number; asked?: boolean; /** Files added by hand that were seen. */ hand?: number; /** Sources that were not read to their end when the last look began. */ first?: string[] }
const saved = (store: Store): ImportState | null => {
  try {
    const value = JSON.parse(store.getSetting(STATE) ?? 'null') as Partial<ImportState> | null;
    return typeof value?.since === 'number' ? { ...value, since: value.since } : null;
  } catch { return null; }
};
export const importState = (store: Store): ImportState => saved(store) ?? { since: 0 };
export const saveImportState = (store: Store, state: ImportState) => store.setSetting(STATE, JSON.stringify(state));

/** Without this, a project full of old folders would show them all as new. */
export function beginImports(store: Store, now: number) {
  if (!saved(store)) saveImportState(store, { since: now - FRESH });
}
/** What follows goes on without the card, but only where a model was already allowed to. `goesOn` says so. */
export function closeResult(store: Store, now: number, goesOn: boolean) {
  const { from, left, asked, first } = importState(store);
  saveImportState(store, { since: now, first, ...(goesOn && from !== undefined && { from, left, asked }) });
}

/** Files of the folders and zips connected since then, and those added by hand since then. */
const FILES = `FROM mind_files f JOIN mind_sources s ON s.id = f.source_id WHERE s.id IN (SELECT value FROM json_each(?1)) AND (s.kind != 'upload' OR f.updated_at > ?2)`;

/** Null while there is no import to tell about: none since then, or the first look is not over. */
export function importResult(store: Store, sources: Sources, review: ReviewService, questions?: Pick<QuestionMaker, 'about'>): ImportResult | null {
  const { since, from } = importState(store);
  const connected = sources.list().filter(({ createdAt, undone }) => createdAt > since && !undone);
  // One that is paused before its end stays as it is, so what it has is told.
  if (connected.some(({ scannedAt, paused }) => scannedAt === null && !paused)) return null;
  const { n: byHand } = store.db.query("SELECT count(*) AS n FROM mind_files f JOIN mind_sources s ON s.id = f.source_id WHERE s.kind = 'upload' AND f.updated_at > ?").get(since) as { n: number };
  const hand = byHand >= SEVERAL ? store.db.query("SELECT id FROM mind_sources WHERE kind = 'upload'").all() as { id: string }[] : [];
  if (!connected.length && !hand.length) return null;
  const ids = JSON.stringify([...connected, ...hand].map(({ id }) => id));

  const { n: read } = store.db.query(`SELECT count(*) AS n ${FILES} AND f.state = 'done'`).get(ids, since) as { n: number };
  const records = store.db.query(`SELECT r.collection_id AS collectionId, count(DISTINCT r.id) AS n FROM records r WHERE r.deleted = 0 AND r.id IN (SELECT f.record_id ${FILES} AND f.state = 'done')
    GROUP BY 1 ORDER BY n DESC, 1`).all(ids, since) as ImportResult['records'];
  const made = recordsSince(store, ids, since);
  const cut = store.db.query(`SELECT DISTINCT f.record_id AS id ${FILES} AND f.state = 'done' AND ${IS_CUT.replace('reason', 'f.reason')}`).all(ids, since) as { id: string | null }[];
  const cutRecords = cut.flatMap(({ id }) => { const record = id && made.has(id) ? store.links.describe(id) : null; return record ? [record] : []; });
  const linked = (store.db.query(`SELECT count(*) AS n FROM record_relationships WHERE status = 'active' AND created_at > ?1
    AND (source_id IN (SELECT value FROM json_each(?2)) OR target_id IN (SELECT value FROM json_each(?2)))`).get(since, JSON.stringify([...made])) as { n: number }).n;
  const suggested = review.report().items.filter(({ kind, left, right }) => kind === 'connect' && (made.has(left.id) || made.has(right.id))).length;
  return {
    sources: connected.map(({ id, name }) => ({ id, name })), byHand: hand.length ? byHand : 0, read, records,
    cut: cutRecords.slice(0, CUT_SHOWN), cutMore: Math.max(0, cutRecords.length - CUT_SHOWN),
    notRead: notRead(store, sources, ids, since), linked, suggested, questions: questions?.about(made).slice(0, QUESTIONS) ?? [],
    over: from === undefined,
  };
}

/** The records of everything imported since then. */
export function importedSince(store: Store, sources: Sources, since: number) {
  const ids = [...sources.list().filter(({ createdAt, undone }) => createdAt > since && !undone).map(({ id }) => id),
    ...(store.db.query("SELECT id FROM mind_sources WHERE kind = 'upload'").all() as { id: string }[]).map(({ id }) => id)];
  return recordsSince(store, JSON.stringify(ids), since);
}

function recordsSince(store: Store, ids: string, since: number): ReadonlySet<string> {
  return new Set((store.db.query(`SELECT id FROM records WHERE deleted = 0 AND id IN (SELECT f.record_id ${FILES} AND f.state = 'done')`).all(ids, since) as { id: string }[]).map(({ id }) => id));
}

const WHAT: Partial<Record<FileKind, NonNullable<NotRead['what']>>> = { image: 'image', media: 'media' };

/** `ids`: a JSON list of sources. `since` counts only for files added by hand. */
export function notRead(store: Store, sources: Sources, ids: string, since: number): NotRead[] {
  const rows = store.db.query(`SELECT f.source_id AS source, f.path, coalesce(f.reason, 'data_file_invalid') AS reason, s.kind != 'upload' AND NOT s.paused AS again ${FILES} AND f.${UNREAD}`)
    .all(ids, since) as { source: string; path: string; reason: string; again: number }[];
  const waiting = new Map((JSON.parse(ids) as string[]).map((id) => [id, unsettled(sources, id)]));
  const found = new Map<string, NotRead>();
  const add = (reason: string, n: number, again: number, what?: NotRead['what']) => {
    const key = `${reason} ${what ?? ''}`;
    const group = found.get(key) ?? { reason, ...(what && { what }), n: 0, again: 0 };
    found.set(key, group);
    group.n += n;
    group.again += again;
  };
  for (const { source, path, reason, again } of rows) {
    if (waiting.get(source)?.has(path)) continue;
    const kind = kindOf(path);
    add(reason, 1, again, reason === 'data_media_needs_setup' ? WHAT[kind] : reason === 'data_empty_text' && kind === 'pdf' ? 'scan' : undefined);
  }
  for (const id of JSON.parse(ids) as string[]) {
    const look = sources.live.get(id)?.look;
    if (look?.locked.length) add('mind_no_access', look.locked.length, look.locked.length);
    if (look?.over) add('mind_truncated', look.over, 0, 'over');
  }
  return [...found.values()].sort((a, b) => b.n - a.n || a.reason.localeCompare(b.reason));
}
