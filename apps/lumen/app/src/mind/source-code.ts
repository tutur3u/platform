import { isCode } from '../data/code-types';
import type { Store } from '../db/store';
import { type Look, readZip, walkFolder } from './files';
import { deleteAll, sorted } from './import-removal';
import type { PutBacks } from './put-back';
import { secretName } from './secret-files';

/** The reason of a file with code that waits until the person asks for it. */
export const CODE = 'mind_code';
export { CODE_KEY } from '../data/code-keys';

/** What the person said about the code of a source. Only `all` is a yes. `new`: nothing yet, and it was connected since Lumen reads code, so they are asked where they added it. */
export type CodeChoice = 'new' | 'all' | 'none';
const setting = (id: string) => `mind.code.${id}`;
export const codeChoice = (store: Store, id: string) => store.getSetting(setting(id)) as CodeChoice | null;
export const chooseCode = (store: Store, id: string, choice: CodeChoice | null) => store.setSetting(setting(id), choice);

/** Whether the code of this source waits until the person asks for it, however little there is. */
export const codeWaits = (store: Store, id: string) => codeChoice(store, id) !== 'all';

/**
 * Files with code in a source that wait for the person. Those a look has just found and not come to yet (`pending`) count too,
 * so the question and its number are there at once. Code that has a record already is kept up to date and does not wait.
 */
export function waitingCode(store: Store, id: string, pending: ReadonlySet<string> = new Set()) {
  const { n } = store.db.query('SELECT count(*) AS n FROM mind_files WHERE source_id = ? AND reason = ?').get(id, CODE) as { n: number };
  const found = codeWaits(store, id) ? [...pending].filter(isCode) : [];
  if (!found.length) return n;
  const counted = store.db.query(`SELECT count(*) AS n FROM mind_files WHERE source_id = ? AND (reason = ? OR record_id IS NOT NULL)
    AND path IN (SELECT value FROM json_each(?))`).get(id, CODE, JSON.stringify(found)) as { n: number };
  return n + found.length - counted.n;
}

/** The same for one that was just added and has no answer yet. The code of others waits too, and only their own page asks about it. */
export const askedCode = (store: Store, id: string, pending?: ReadonlySet<string>) => codeChoice(store, id) === 'new' ? waitingCode(store, id, pending) : 0;

/** Live records that came from files with code. */
export const codeRecords = (store: Store, id: string) => (store.db.query(`SELECT f.path, f.record_id AS record FROM mind_files f
  JOIN records r ON r.id = f.record_id AND r.deleted = 0 WHERE f.source_id = ?`).all(id) as { path: string; record: string }[])
  .filter(({ path }) => isCode(path)).map(({ record }) => record);

/** Records looked at and deleted between two looks at the clock, and how long one step may keep others waiting. */
const TOGETHER = 10;
const STEP_MS = 40;

/**
 * Deletes these records step by step while Lumen goes on. Every one is looked at again, so one that became the person's since
 * they were counted stays. Their files wait as if they had never been read, so asking for the code again brings them back.
 */
async function takeOut(store: Store, id: string, records: readonly string[], ended: () => boolean) {
  const forget = store.db.query(`UPDATE mind_files SET state = 'skipped', reason = ?, record_id = NULL, text_hash = NULL
    WHERE source_id = ? AND record_id IN (SELECT value FROM json_each(?))`);
  for (let next = 0; next < records.length && !ended();) {
    store.db.transaction(() => {
      const started = performance.now();
      do {
        const { goes } = sorted(store, id, records.slice(next, next + TOGETHER));
        deleteAll(store, goes);
        forget.run(CODE, id, JSON.stringify(goes));
        next += TOGETHER;
      } while (next < records.length && performance.now() - started < STEP_MS);
    }).immediate();
    await Bun.sleep(1);
  }
}

/** As many names as Activity has room for. The page of the source lists all of them. */
export function heldNames(paths: readonly string[]) {
  const shown: string[] = [];
  for (const path of paths) if (!secretName(path) && shown.join(', ').length + path.length < 400) shown.push(path);
  return shown.length < paths.length ? [...shown, '…'].join(', ') : shown.join(', ');
}

/** What a source does with files of code. */
export class SourceCode {
  /** `there` ends when there is no such source. `agreed` gives the records that the person saw and agreed to delete. */
  constructor(private readonly store: Store, private readonly returning: PutBacks, private readonly there: (id: string) => unknown, private readonly agreed: (id: string, seen: string) => string[]) {}

  /** The files of a source. Code that is a record already stays in it, also when the project leaves it out since. */
  files(source: { id: string; kind: string; path: string }, signal: AbortSignal, look?: Look) {
    const kept = (this.store.db.query('SELECT path FROM mind_files WHERE source_id = ? AND record_id IS NOT NULL').all(source.id) as { path: string }[]).map(({ path }) => path);
    return (source.kind === 'zip' ? readZip : walkFolder)(source.path, signal, look, new Set(kept.filter(isCode)));
  }

  /** Of the files that are gone, those that are missed. Code that never became a record is not, also when a project leaves it out since. */
  missed<Row extends { path: string; record_id: string | null }>(id: string, away: readonly Row[]) {
    const forget = this.store.db.query('DELETE FROM mind_files WHERE source_id = ? AND path = ?');
    return away.filter((row) => { if (row.record_id || !isCode(row.path)) return true; forget.run(id, row.path); return false; });
  }

  /** Reads the code of a source too, from its next look on, however much there is. */
  read(id: string) {
    this.there(id);
    chooseCode(this.store, id, 'all');
  }

  /**
   * Reads no code of a source any more. With `seen` the records that came from it go too, except those the person made their
   * own. Ends when they are gone. When that stops early, the others are still here and can be taken out the same way.
   */
  leave(id: string, seen?: string): Promise<void> {
    const goes = this.store.db.transaction(() => {
      this.there(id);
      this.returning.idle(id);
      const goes = seen === undefined ? [] : this.agreed(id, seen);
      chooseCode(this.store, id, 'none');
      return goes;
    }).immediate();
    return takeOut(this.store, id, goes, () => this.returning.over);
  }
}
