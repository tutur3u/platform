import { HistoryStore } from '../data/history';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import { deleteAll, sorted } from './import-removal';
import { type Away, away, longer, returned, save, type Saved, saved, setting } from './undo-note';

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
  /** Set while the records are being deleted. */
  going: { done: number; total: number } | null;
  /** The undo itself ended before its last record. The others are still here. */
  partly: boolean;
  /** The records go because the source is being disconnected, which happens together with the last of them. */
  leaving: boolean;
  /** Why the last try ended early. */
  error: string | null;
}

/** Lets go of an undo that is not put back to its end. What came back already no longer waits for the rest. */
export function forgetUndo(store: Store, id: string) {
  const undo = saved(store, id);
  if (undo?.begun) store.links.stopWaiting(returned(store, undo), undo.links);
  store.setSetting(setting(id), null);
}

/** How the last Put back that reached its end went, for as long as Lumen runs. */
export interface CameBack {
  /** Those it brought back, without any that somebody brought back alone meanwhile. */
  records: number;
  /** Could not be brought back, because their earlier version is gone from the history. */
  lost: number;
}

interface Running { way: 'undo' | 'leave' | 'back'; done: number; total: number; /** Brought back so far. */ back: number; stop: boolean; ended: Promise<void> }

const REFUSED = { undo: 'import_being_undone', leave: 'import_leaving', back: 'import_coming_back' } as const;

/** Disconnects a source once its records are gone: `last` in the transaction of the last step, `then` after that is saved. */
export interface Leave { last: (deleted: number) => void; then: () => void; /** All of them in one step, however long it takes. */ whole: boolean }

/** How many records are looked at and deleted between two looks at the clock. */
const TOGETHER = 10;

/**
 * Deletes the records of an import, and puts back what that deleted and nothing else: not what was deleted before or by
 * somebody else meanwhile, nor what was brought back since.
 *
 * Both work in short steps, each a transaction of its own, so everything else in Lumen goes on. Ending between two of them,
 * by the person, by quitting or by a crash, leaves every record either here or deleted, and the note of the undo says which
 * ones it deleted. The note only goes together with the last step of putting back, so the rest can always be put back later.
 */
export class PutBacks {
  /** The longest that one step keeps others waiting, give or take one record. */
  stepMs = 40;
  private readonly running = new Map<string, Running>();
  private readonly errors = new Map<string, string>();
  private readonly ended = new Map<string, CameBack>();
  private closed = false;

  constructor(private readonly store: Store) {}

  close() { this.closed = true; }
  /** Whether Lumen is closing, so that nothing more is begun. */
  get over() { return this.closed; }
  has(id: string) { return this.running.has(id); }
  stop(id: string) { const run = this.running.get(id); if (run) run.stop = true; }
  forget(id: string) { this.errors.delete(id); this.ended.delete(id); }
  cameBack(id: string): CameBack | null { return this.ended.get(id) ?? null; }

  state(id: string): Undone | null {
    const undo = saved(this.store, id);
    if (!undo) return null;
    const rows = away(this.store, undo);
    const restorable = rows.filter((row) => row.before !== null).length;
    const run = this.running.get(id);
    return {
      at: undo.at, deleted: undo.deleted, restorable, lost: rows.length - restorable, since: undo.deleted - rows.length,
      begun: undo.begun === true && undo.left === undefined && !run, partly: undo.left !== undefined && !run, leaving: undo.leaving !== undefined,
      back: run?.way === 'back' ? { done: run.done, total: run.total } : null, going: run && run.way !== 'back' ? { done: run.done, total: run.total } : null, error: this.errors.get(id) ?? null,
    };
  }

  /** Resolves when nothing is under way for this source. */
  async settled(id: string) { await this.running.get(id)?.ended; }

  /** Refuses what cannot happen while records are deleted or put back. */
  idle(id: string) {
    const run = this.running.get(id);
    if (run) throw new LumenError(REFUSED[run.way], 409);
  }

  /** Whether an undo ended before its last record and nothing was put back since, so that the rest can go too. */
  partly(id: string) {
    const undo = saved(this.store, id);
    return !this.running.has(id) && undo?.left !== undefined && undo.leaving === undefined;
  }

  /**
   * Begins to delete these records, in the transaction of the caller that counted them. Most imports are gone with this. The
   * function it returns goes on with the others, and is called once that transaction is saved. With `leave`, the source is
   * disconnected together with the last of them. Until then nothing is final: it can end early and be put back like an undo.
   */
  undo(id: string, goes: readonly string[], at: number, paused: boolean, leave?: Leave): () => void {
    const before = saved(this.store, id);
    // Those brought back since an undo that ended early were counted again, so they are not counted twice.
    const undo: Saved = before ? { ...before, deleted: away(this.store, before).length } : { at, paused, from: 0, to: 0, links: { from: 0, to: 0 }, deleted: 0 };
    if (leave) undo.leaving ??= 0;
    const run: Running = { way: leave ? 'leave' : 'undo', done: this.take(id, undo, goes, 0, leave), total: goes.length, back: 0, stop: false, ended: Promise.resolve() };
    return () => {
      this.forget(id);
      if (run.done === goes.length) leave?.then();
      else void this.begin(id, run, (now) => {
        run.done = this.store.db.transaction(() => this.take(id, now, goes, run.done, leave)).immediate();
        if (run.done < goes.length) return false;
        leave?.then();
        return true;
      });
    };
  }

  /** One step. Every record is looked at again, so one that became the person's since they were counted stays. */
  private take(id: string, undo: Saved, goes: readonly string[], from: number, leave?: Leave) {
    const started = performance.now();
    let next = from;
    let now = undo;
    do {
      const part = goes.slice(next, next + TOGETHER);
      const { versions, links } = deleteAll(this.store, sorted(this.store, id, part).goes);
      if (versions.length) now = { ...now, parts: undefined, ...longer(now, Math.min(...versions), Math.max(...versions)), links: longer(now.links, links.from, links.to), deleted: now.deleted + versions.length, leaving: now.leaving === undefined ? undefined : now.leaving + versions.length };
      next += part.length;
    } while (next < goes.length && (leave?.whole || performance.now() - started < this.stepMs));
    save(this.store, id, { ...now, left: goes.length - next || undefined });
    if (next === goes.length) leave?.last(now.leaving ?? 0);
    return next;
  }

  /** Puts back. `end` is called in the last transaction, with whether the source was paused before the undo. Resolves when the work ended, however it did. */
  start(id: string, end: (paused: boolean) => void): Promise<void> {
    const running = this.running.get(id);
    if (running?.way === 'back') return running.ended;
    this.idle(id);
    const undo = saved(this.store, id);
    if (!undo) throw new LumenError('import_not_undone', 409);
    const rows = away(this.store, undo).filter((row) => row.before !== null);
    if (rows.length > this.room()) throw new LumenError('limit_reached');
    this.forget(id);
    const run: Running = { way: 'back', done: 0, total: rows.length, back: 0, stop: false, ended: Promise.resolve() };
    return this.begin(id, run, (now) => {
      if (run.done === rows.length) {
        const lost = this.store.db.transaction(() => this.finish(id, now, end)).immediate();
        this.ended.set(id, { records: run.back, lost });
        return true;
      }
      const { next, back } = this.store.db.transaction(() => this.step(id, now, rows, run.done)).immediate();
      run.done = next;
      run.back += back;
      return false;
    });
  }

  /** Does one step after the other until `step` says that it was the last. */
  private begin(id: string, run: Running, step: (undo: Saved) => boolean) {
    const work = async () => {
      for (;;) {
        // Requests that came in meanwhile are answered here.
        await Bun.sleep(1);
        if (this.closed || run.stop) return;
        const undo = saved(this.store, id);
        // Disconnected, or put back by somebody else.
        if (!undo || step(undo)) return;
      }
    };
    this.running.set(id, run);
    run.ended = work().catch((error) => {
      if (!this.closed) this.errors.set(id, error instanceof LumenError ? error.code : 'internal_error');
    }).finally(() => { this.running.delete(id); });
    return run.ended;
  }

  /** How many more records Lumen can hold. */
  private room() {
    return LIMITS.records - (this.store.db.query('SELECT count(*) AS n FROM records WHERE deleted = 0').get() as { n: number }).n;
  }

  private step(id: string, undo: Saved, rows: readonly Away[], from: number) {
    const { db, links } = this.store;
    const history = new HistoryStore(this.store);
    const latest = db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?');
    const started = performance.now();
    const room = this.room();
    if (room < 1) throw new LumenError('limit_reached');
    const newest = () => (db.query('SELECT coalesce(max(id), 0) AS id FROM record_versions').get() as { id: number }).id;
    const first = newest() + 1;
    const there = db.query('SELECT 1 FROM record_versions WHERE id = ?');
    const back: string[] = [];
    let next = from;
    links.adding(() => {
      do {
        const row = rows[next++]!;
        // Brought back or deleted for good since the work began.
        if ((latest.get(row.id) as { id: number | null }).id !== row.version) continue;
        // Its history was cleaned up since then, so there is nothing to bring back.
        if (!there.get(row.before)) continue;
        links.returning(links.ledFrom(row.id, undo.links), () => history.restore(row.id, row.before!, false, row.version));
        back.push(row.id);
      } while (next < rows.length && back.length < room && performance.now() - started < this.stepMs);
    });
    links.leadBack(back, undo.links, undo.from);
    save(this.store, id, { ...undo, begun: true, left: undefined, leaving: undefined, own: longer(undo.own ?? { from: 0, to: 0 }, first, newest()) });
    // A build that did not know about undo may have looked at its files meanwhile and passed over them. They are read again.
    db.query(`UPDATE mind_files SET state = 'done', reason = NULL, mtime = -1 WHERE source_id = ? AND reason = 'mind_deleted' AND record_id IN (SELECT value FROM json_each(?))`)
      .run(id, JSON.stringify(back));
    return { next, back: back.length };
  }

  private finish(id: string, undo: Saved, end: (paused: boolean) => void) {
    const { links } = this.store;
    const back = returned(this.store, undo);
    // Links from records that were deleted before the undo and brought back during it.
    links.reconnect(back, true);
    // A record that somebody brought back alone did not take along the links that led to it.
    links.leadStrays(back, undo.links, undo.from);
    const lost = away(this.store, undo).length;
    forgetUndo(this.store, id);
    end(undo.paused);
    return lost;
  }
}
