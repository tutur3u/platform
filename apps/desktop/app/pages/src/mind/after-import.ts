import type { Store } from '../db/store';
import { importedSince, type ImportState, importState, saveImportState } from './import-result';
import type { Sources } from './sources';

/** The background work a model does. */
export type Task = 'brief' | 'links' | 'facts' | 'questions';
/** Requests that may follow one import right away. What is left after them goes on at the usual pace. */
export const FOLLOW = 10;
/** A single file added by hand waits for company, like every other new record. */
const SEVERAL = 2;

/**
 * What follows an import by itself. Usually new records wait for company and for a quiet time. After an import the person
 * waits for them, so the requests come one after another. Each still needs the same yes and counts for the same daily limits.
 */
export class AfterImport {
  /** What is still to do, the next first, as of the last pass, so that a page can ask every second without reading all records. */
  tasks: Task[] = [];
  /** Records whose connections were looked for, of those imported. */
  progress: { done: number; total: number } | null = null;
  constructor(private readonly store: Store, private readonly sources: Sources) {}

  /** Before a look: which sources were never read to their end. Kept, because Lumen can be closed right after one was. */
  before() {
    const state = importState(this.store);
    const first = this.sources.list().filter(({ id, scannedAt, paused }) => (scannedAt === null && !paused) || state.first?.includes(id)).map(({ id }) => id);
    this.remember(state, first);
  }

  private remember(state: ImportState, first: string[]) {
    if (first.join() !== (state.first ?? []).join()) saveImportState(this.store, { ...state, first });
  }

  private byHand() {
    return (this.store.db.query("SELECT count(*) AS n FROM mind_files f JOIN mind_sources s ON s.id = f.source_id WHERE s.kind = 'upload' AND f.state = 'done' AND f.updated_at > ?")
      .get(importState(this.store).since) as { n: number }).n;
  }

  /** After the look. A folder that is read again brings nothing here: only a first look, or several files added by hand. */
  after() {
    const state = importState(this.store);
    const read = this.sources.list().filter(({ id, scannedAt }) => state.first?.includes(id) && scannedAt !== null);
    const whole = read.some(({ files }) => files.done > 0);
    const first = (state.first ?? []).filter((id) => !read.some((source) => source.id === id));
    const hand = this.byHand();
    if (!whole && hand - (state.hand ?? 0) < SEVERAL) {
      this.remember(state, first);
      return false;
    }
    saveImportState(this.store, { ...state, first, from: state.from ?? state.since, left: FOLLOW, asked: false, hand });
    return true;
  }

  /** The records it is about, or null when nothing follows. */
  records(): ReadonlySet<string> | null {
    const { from } = importState(this.store);
    return from === undefined ? null : importedSince(this.store, this.sources, from);
  }

  get left() { return importState(this.store).left ?? 0; }
  /** Whether questions about these records were looked for since a model last read them. */
  get asked() { return importState(this.store).asked === true; }

  get next(): Task | null { return this.tasks[0] ?? null; }

  /** One request went out, whatever came of it. */
  used() { const state = importState(this.store); saveImportState(this.store, { ...state, left: Math.max(0, (state.left ?? 0) - 1), asked: false }); }
  /** It did not go out after all. */
  back() {
    const state = importState(this.store);
    if (state.from !== undefined) saveImportState(this.store, { ...state, left: Math.min(FOLLOW, (state.left ?? 0) + 1) });
  }
  questioned() { saveImportState(this.store, { ...importState(this.store), asked: true }); }

  end() {
    this.tasks = [];
    this.progress = null;
    const { since, hand, first } = importState(this.store);
    saveImportState(this.store, { since, hand, first });
  }
}
