import { HistoryStore } from '../data/history';
import type { LinkSpan } from '../db/links';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';

/** An import that was undone, and what became of the records it deleted. */
export interface Undone {
  at: number; deleted: number;
  /** Can still be put back. */
  restorable: number;
  /** Still deleted, but their earlier version is gone from the history. */
  lost: number;
  /** Brought back or deleted for good since then, by whatever way. */
  since: number;
  /** Putting them back began and ended before the last one. */
  begun: boolean;
  /** Set while they are put back. */
  back: { done: number; total: number } | null;
  /** Why the last try ended early. */
  error: string | null;
}

/**
 * `from` and `to` are the first and last version the undo wrote, and `links` the entries in the history of links. Nobody else
 * writes between them, so they name its records and their links.
 */
interface Saved { at: number; from: number; to: number; links: LinkSpan; deleted: number; paused: boolean; begun?: boolean }

const setting = (id: string) => `mind.undo.${id}`;
const saved = (store: Store, id: string) => JSON.parse(store.getSetting(setting(id)) ?? 'null') as Saved | null;
const save = (store: Store, id: string, value: Saved) => store.setSetting(setting(id), JSON.stringify(value));
export const isUndone = (store: Store, id: string) => store.getSetting(setting(id)) !== null;

export function rememberUndo(store: Store, id: string, { versions, links }: { versions: readonly number[]; links: LinkSpan }, at: number, paused: boolean) {
  save(store, id, { at, from: versions.reduce((a, b) => Math.min(a, b)), to: versions.reduce((a, b) => Math.max(a, b)), links, deleted: versions.length, paused });
}

interface Away { id: string; /** The deletion. */ version: number; /** The version before it. */ before: number | null }

/** Records the undo deleted that are still deleted by it. */
function away(store: Store, { from, to }: Saved) {
  return store.db.query(`SELECT v.record_id AS id, v.id AS version,
      (SELECT CASE WHEN p.deleted = 0 THEN p.id END FROM record_versions p WHERE p.record_id = v.record_id AND p.id < v.id ORDER BY p.id DESC LIMIT 1) AS before
    FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 1
    WHERE v.id BETWEEN ? AND ? AND v.deleted = 1 AND v.id = (SELECT max(id) FROM record_versions WHERE record_id = v.record_id) ORDER BY v.id`)
    .all(from, to) as Away[];
}

/** Records the undo deleted that are here again. */
const returned = (store: Store, { from, to }: Saved) => (store.db.query(`SELECT DISTINCT v.record_id AS id FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 0
  WHERE v.id BETWEEN ? AND ? AND v.deleted = 1`).all(from, to) as { id: string }[]).map((row) => row.id);

/** Lets go of an undo that is not put back to its end. What came back already no longer waits for the rest. */
export function forgetUndo(store: Store, id: string) {
  const undo = saved(store, id);
  if (undo?.begun) store.links.stopWaiting(returned(store, undo), undo.links);
  store.setSetting(setting(id), null);
}

interface Running { done: number; total: number; stop: boolean; ended: Promise<void> }

/**
 * Puts back what an undo deleted and nothing else: not what was deleted before, nor what was brought back since.
 *
 * It works in short steps, each a transaction of its own, so everything else in Lumen goes on. Ending between two of them,
 * by the person, by quitting or by a crash, leaves every record either as it was or still deleted. The undo is only
 * forgotten together with the last step, so the rest can be put back later.
 */
export class PutBacks {
  /** The longest that one step keeps others waiting, give or take one record. */
  stepMs = 40;
  private readonly running = new Map<string, Running>();
  private readonly errors = new Map<string, string>();
  private closed = false;

  constructor(private readonly store: Store) {}

  close() { this.closed = true; }
  has(id: string) { return this.running.has(id); }
  stop(id: string) { const run = this.running.get(id); if (run) run.stop = true; }
  forget(id: string) { this.errors.delete(id); }

  state(id: string): Undone | null {
    const undo = saved(this.store, id);
    if (!undo) return null;
    const rows = away(this.store, undo);
    const restorable = rows.filter((row) => row.before !== null).length;
    const run = this.running.get(id);
    return {
      at: undo.at, deleted: undo.deleted, restorable, lost: rows.length - restorable, since: undo.deleted - rows.length,
      begun: undo.begun === true && !run, back: run ? { done: run.done, total: run.total } : null, error: this.errors.get(id) ?? null,
    };
  }

  /** `end` is called in the last transaction, with whether the source was paused before the undo. Resolves when the work ended, however it did. */
  start(id: string, end: (paused: boolean) => void): Promise<void> {
    const running = this.running.get(id);
    if (running) return running.ended;
    const undo = saved(this.store, id);
    if (!undo) throw new LumenError('import_not_undone', 409);
    const rows = away(this.store, undo).filter((row) => row.before !== null);
    this.room(rows.length);
    this.errors.delete(id);
    const run: Running = { done: 0, total: rows.length, stop: false, ended: Promise.resolve() };
    this.running.set(id, run);
    run.ended = this.work(id, run, rows, end).catch((error) => {
      if (!this.closed) this.errors.set(id, error instanceof LumenError ? error.code : 'internal_error');
    }).finally(() => { this.running.delete(id); });
    return run.ended;
  }

  private room(more: number) {
    const { n } = this.store.db.query('SELECT count(*) AS n FROM records WHERE deleted = 0').get() as { n: number };
    if (n + more > LIMITS.records) throw new LumenError('limit_reached');
  }

  private async work(id: string, run: Running, rows: readonly Away[], end: (paused: boolean) => void) {
    for (;;) {
      // Requests that came in meanwhile are answered here.
      await Bun.sleep(1);
      if (this.closed || run.stop) return;
      const undo = saved(this.store, id);
      // Disconnected, or put back by somebody else.
      if (!undo) return;
      if (run.done === rows.length) {
        this.store.db.transaction(() => this.finish(id, undo, end)).immediate();
        return;
      }
      run.done = this.store.db.transaction(() => this.step(id, undo, rows, run.done)).immediate();
    }
  }

  private step(id: string, undo: Saved, rows: readonly Away[], from: number) {
    const { db, links } = this.store;
    const history = new HistoryStore(this.store);
    const latest = db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?');
    const started = performance.now();
    if (!undo.begun) save(this.store, id, { ...undo, begun: true });
    this.room(1);
    const back: string[] = [];
    let next = from;
    links.adding(() => {
      do {
        const row = rows[next++]!;
        // Brought back or deleted for good since the work began.
        if ((latest.get(row.id) as { id: number | null }).id !== row.version) continue;
        links.returning(links.ledFrom(row.id, undo.links), () => history.restore(row.id, row.before!, false, row.version));
        back.push(row.id);
      } while (next < rows.length && performance.now() - started < this.stepMs);
    });
    links.leadBack(back, undo.links);
    // A build that did not know about undo may have looked at its files meanwhile and passed over them. They are read again.
    db.query(`UPDATE mind_files SET state = 'done', reason = NULL, mtime = -1 WHERE source_id = ? AND reason = 'mind_deleted' AND record_id IN (SELECT value FROM json_each(?))`)
      .run(id, JSON.stringify(back));
    return next;
  }

  private finish(id: string, undo: Saved, end: (paused: boolean) => void) {
    // Links from records that were deleted before the undo and brought back during it.
    this.store.links.reconnect(returned(this.store, undo), true);
    forgetUndo(this.store, id);
    end(undo.paused);
  }
}
