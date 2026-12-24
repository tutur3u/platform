import type { Store } from '../db/store';
import { source } from './import-report';
import type { Sources } from './sources';
import { MOVED } from './types';

/** One look through a source that found something new, as counted then. */
export interface ImportRun {
  /** Its newest entry in Activity. */
  id: number;
  /** When it ended. When it began is not kept. */
  at: number;
  added: number; updated: number;
  /** Only moved or renamed: they kept their records. */
  moved: number;
  /** Of those added and updated, the ones kept only in part. */
  cut: number;
  skipped: number; failed: number; missing: number;
  /** Why the source could not be looked through. */
  error: string | null;
}
/** The latest first. `more` when there are older ones than these. */
export interface ImportRuns { runs: ImportRun[]; more: boolean }

/** In the order a run writes them, each at most once. Only files that were skipped may take two: those named with their reason, and the others. */
const KINDS = ['missing', 'added', 'updated', 'moved', 'cut', 'skipped', 'failed', 'error'] as const;
type Kind = (typeof KINDS)[number];
const RUNS = 50;
/** A run writes everything at its end, so its entries lie closer together than this. */
const TOGETHER = 1_000;

/** Read from Activity, which keeps the last entries of everything Lumen did. Nothing is written for it. */
export function importRuns(store: Store, sources: Sources, id: string): ImportRuns {
  source(sources, id);
  const rows = store.db.query(`SELECT id, ts, kind, count, detail FROM mind_events
    WHERE source_id = ? AND kind IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT ?`)
    .all(id, JSON.stringify(KINDS), (RUNS + 1) * (KINDS.length + 1)) as { id: number; ts: number; kind: Kind; count: number; detail: string | null }[];
  const runs: ImportRun[] = [];
  let last: { ts: number; order: number; named: boolean } | undefined;
  // Newest first, so within a run the order goes down.
  for (const { kind: written, ...row } of rows) {
    const kind = written === 'updated' && row.detail === MOVED ? 'moved' : written;
    const order = KINDS.indexOf(kind);
    const named = kind === 'skipped' && row.detail !== null;
    if (!last || order > last.order || (order === last.order && (last.named || !named)) || Math.abs(last.ts - row.ts) > TOGETHER) {
      runs.push({ id: row.id, at: row.ts, added: 0, updated: 0, moved: 0, cut: 0, skipped: 0, failed: 0, missing: 0, error: null });
    }
    const run = runs.at(-1)!;
    if (kind === 'error') run.error = row.detail ?? 'data_file_invalid';
    else run[kind] += row.count;
    last = { ts: row.ts, order, named };
  }
  return { runs: runs.slice(0, RUNS), more: runs.length > RUNS };
}
