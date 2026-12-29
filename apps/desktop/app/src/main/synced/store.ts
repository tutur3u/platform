import { type Db, meta, setMeta } from '../this-mac/database.ts';
import { NotAllowed } from '../this-mac/fields.ts';
import { Store, type StoreOptions } from '../this-mac/store.ts';
import type { Edit, Outbox } from './outbox.ts';
import {
  type Entry,
  type Fields,
  type Kind,
  PARTS,
  pick,
  same,
  type Value,
  valueOf,
} from './protocol.ts';

/** What the server had last, beside what the screens show. */
const BASE = `
  CREATE TABLE base (
    kind TEXT NOT NULL,
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    value TEXT NOT NULL
  ) STRICT;`;

const TABLE = { list: 'lists', task: 'tasks' } as const;
const KINDS: Kind[] = ['list', 'task'];
const namesOf = (kind: Kind) => Object.values(PARTS[kind]).flat();
/** The deletion of an entry is the mark that it is in the trash. */
const columnOf = (name: string) => (name === 'trash' ? 'deletion' : name);

/** An entry as a line of JSON, from a row of the store. */
const asJson = (kind: Kind, row: string) =>
  `json_object(${namesOf(kind)
    .map((name) => `'${name}', ${row}"${columnOf(name)}"`)
    .join(', ')})`;

/** Fills a new file before it gets its name. */
export function fillCache(db: Db): void {
  // The first lists of a place on this Mac are not of this workspace.
  db.exec(BASE);
}

/**
 * The same store as "This Mac", for one workspace of an account. So every
 * screen works the same with it. Each change goes into the outbox in the same
 * step, whichever way it was made.
 */
export class SyncedStore extends Store {
  readonly #outbox: Outbox;
  readonly #mayWrite: () => boolean;
  readonly #wrote: () => void;
  readonly #now: () => Date;
  /** Entries as a page last showed them to somebody who may change them. */
  readonly #seen: Map<string, Fields>;
  /** Entries as they were added here, with what was changed here since. */
  readonly #added = new Map<string, Fields>();

  constructor(
    db: Db,
    outbox: Outbox,
    options: Pick<StoreOptions, 'now' | 'names'>,
    {
      mayWrite,
      wrote,
      seen,
    }: { mayWrite(): boolean; wrote(): void; seen: Map<string, Fields> }
  ) {
    db.pragma('secure_delete = 1');
    super(db, { ...options, copy: () => false, copyFailed() {} });
    this.#outbox = outbox;
    this.#mayWrite = mayWrite;
    this.#wrote = wrote;
    this.#seen = seen;
    this.#now = options.now;
    db.exec(
      'CREATE TEMP TABLE touched (kind TEXT, id TEXT PRIMARY KEY, was TEXT)'
    );
    for (const kind of KINDS)
      db.exec(`
        CREATE TEMP TRIGGER ${kind}_new AFTER INSERT ON main.${TABLE[kind]} BEGIN
          INSERT OR IGNORE INTO touched VALUES ('${kind}', new.id, NULL);
        END;
        CREATE TEMP TRIGGER ${kind}_old AFTER UPDATE ON main.${TABLE[kind]} BEGIN
          INSERT OR IGNORE INTO touched
            VALUES ('${kind}', old.id, ${asJson(kind, 'old.')});
        END;`);
    // The app may have stopped between the two files. The outbox was first.
    db.transaction(() => this.#drawAll())();
  }

  override write<T>(change: (at: number) => T): T {
    return this.#recorded(() => super.write(change));
  }
  override writeNew<T>(change: (at: number) => T): T {
    return this.#recorded(() => super.writeNew(change));
  }
  override makeTable(table: string): void {
    if (table !== 'lists' && table !== 'tasks')
      throw new NotAllowed('kind', 'not in a workspace yet');
  }
  /** For good only with the server. */
  override emptyTrash(): void {
    throw new NotAllowed('trash', 'needs a connection');
  }

  #recorded<T>(run: () => T): T {
    if (!this.#mayWrite()) throw new Error('This workspace is closed');
    // What makes a change may itself use another one.
    if (this.db.inTransaction) return run();
    let takeBack: (() => void) | null = null;
    let result: T;
    let changes: Edit[] = [];
    try {
      result = this.db.transaction(() => {
        this.db.exec('DELETE FROM touched');
        const done = run();
        const { edits, unchanged } = this.#edits();
        changes = edits;
        if (edits.length > 0)
          takeBack = this.#outbox.put(edits, this.#now().getTime());
        for (const { kind, entry } of unchanged) this.draw(kind, entry);
        return done;
      })();
    } catch (error) {
      // Not saved here, so it must not be sent either.
      (takeBack as (() => void) | null)?.();
      throw error;
    }
    for (const { kind, entry, before, after, saw } of changes) {
      const own = this.#own(kind, before, after);
      if (saw) this.#seen.set(entry, { ...saw, ...own });
      const added = this.#added.get(entry);
      if (!before || added) this.#added.set(entry, { ...added, ...own });
    }
    if (takeBack) this.#wrote();
    return result;
  }

  #edits(): { edits: Edit[]; unchanged: Edit[] } {
    const rows = this.db
      .prepare('SELECT kind, id, was FROM touched ORDER BY kind, rowid')
      .all() as { kind: Kind; id: string; was: string | null }[];
    const edits: Edit[] = [];
    const unchanged: Edit[] = [];
    for (const { kind, id, was } of rows) {
      const after = this.#row(kind, id);
      if (!after) continue;
      const before = was === null ? null : (JSON.parse(was) as Fields);
      const saw = before ? this.#seen.get(id) : undefined;
      const edit: Edit = { kind, entry: id, before, after, saw };
      edits.push(edit);
      if (!before || !saw) continue;
      // What came from elsewhere since then was not seen, so it is not replaced
      // without a word. The server finds that it has something else by now.
      for (const names of Object.values(PARTS[kind])) {
        if (same(names, before, after)) continue;
        Object.assign(before, pick(saw, names));
        if (same(names, saw, after)) {
          Object.assign(after, pick(saw, names));
          unchanged.push(edit);
        }
      }
    }
    // The tasks of a deleted list go before it.
    const isGone = ({ kind, before, after }: Edit) =>
      kind === 'list' && before?.trash === null && after.trash !== null;
    return {
      edits: [...edits.filter((one) => !isGone(one)), ...edits.filter(isGone)],
      unchanged,
    };
  }

  /** What this person changed is what they have seen. */
  #own(kind: Kind, before: Fields | null, after: Fields): Fields {
    return Object.fromEntries(
      Object.values(PARTS[kind])
        .filter((names) => !before || !same(names, before, after))
        .flat()
        .map((name) => [name, after[name]])
    );
  }

  /** A page shows this entry, or this much of it, to somebody who may write. */
  saw(kind: Kind, id: string, shown: Fields): void {
    const row = this.#row(kind, id);
    if (!row) return;
    const names = namesOf(kind).filter((name) => name !== 'trash');
    const known = names.filter((name) => Object.hasOwn(shown, name));
    this.#seen.set(id, { ...row, ...pick(shown, known) });
  }
  /**
   * An entry is added again because the first answer got lost. Whoever does
   * that has seen only what they wrote, and nothing that changed since then.
   */
  addedAgain(kind: Kind, id: string, given: Fields): void {
    this.saw(kind, id, this.#added.get(id) ?? given);
  }
  /** Who ticks a task off goes by the list, which is newer than its panel. */
  sawDone(id: string): void {
    const [saw, row] = [this.#seen.get(id), this.#row('task', id)];
    if (saw && row) this.#seen.set(id, { ...saw, completed: row.completed });
  }
  /** Whether it is another one by now than the page has shown. */
  isStale(kind: Kind, id: string): boolean {
    const [saw, row] = [this.#seen.get(id), this.#row(kind, id)];
    return !!saw && !!row && !same(namesOf(kind), saw, row);
  }

  #row(kind: Kind, id: string): Fields | null {
    const text = this.db
      .prepare(`SELECT ${asJson(kind, '')} FROM ${TABLE[kind]} WHERE id = ?`)
      .pluck()
      .get(id) as string | undefined;
    return text === undefined ? null : (JSON.parse(text) as Fields);
  }

  holds(kind: Kind, id: string): boolean {
    return this.#row(kind, id) !== null;
  }

  /** How many entries of the server are really in this file. */
  countBase(): number {
    return this.db.prepare('SELECT count(*) FROM base').pluck().get() as number;
  }

  base(id: string): Entry | null {
    const row = this.db.prepare('SELECT * FROM base WHERE id = ?').get(id) as
      | { kind: Kind; id: string; version: number; value: string }
      | undefined;
    return row ? { ...row, value: JSON.parse(row.value) as Value } : null;
  }

  /** One entry has come back with an answer. */
  take(entry: Entry): void {
    this.db.transaction(() => {
      this.#keep(entry);
      this.draw(entry.kind, entry.id);
    })();
  }

  #keep({ kind, id, version, value }: Entry): void {
    // A part that was read before an answer may be the older of the two.
    this.db
      .prepare(
        `INSERT INTO base VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET
          version = excluded.version, value = excluded.value
         WHERE excluded.version >= base.version AND excluded.kind = base.kind`
      )
      .run(kind, id, version, JSON.stringify(value));
  }

  /** The whole workspace, in one step. What is waiting stays on top of it. */
  takeAll(entries: Entry[], revision: number): void {
    const here = new Set(entries.map(({ id }) => id));
    this.db.transaction(() => {
      this.db.pragma('defer_foreign_keys = 1');
      for (const entry of entries) this.#keep(entry);
      const old = this.db.prepare('SELECT kind, id FROM base').all() as {
        kind: Kind;
        id: string;
      }[];
      const gone = this.db.prepare('DELETE FROM base WHERE id = ?');
      for (const { id } of old) if (!here.has(id)) gone.run(id);
      setMeta(this.db, 'revision', revision);
      this.#drawAll();
    })();
  }

  #drawAll(): void {
    this.db.pragma('defer_foreign_keys = 1');
    // Lists first. A task goes before the list it was in.
    for (const kind of KINDS) {
      const ids = this.db
        .prepare(
          `SELECT id FROM base WHERE kind = ? UNION SELECT id FROM ${TABLE[kind]}`
        )
        .pluck()
        .all(kind) as string[];
      const waiting = this.#outbox.all().filter((one) => one.kind === kind);
      const all = new Set([...ids, ...waiting.map(({ entry }) => entry)]);
      if (kind === 'task') for (const id of all) this.draw(kind, id);
      else
        for (const id of all) if (this.#wanted(kind, id)) this.draw(kind, id);
    }
    for (const id of this.db
      .prepare('SELECT id FROM lists')
      .pluck()
      .all() as string[])
      this.draw('list', id);
  }

  /** What the server has, with everything on top that this person did. */
  #wanted(kind: Kind, id: string): Value | null {
    let value: Fields | null = this.base(id)?.value ?? null;
    for (const one of this.#outbox.of(id)) {
      if (one.part === 'new') value ??= one.after;
      // It is gone over there. The outbox still has what the person typed.
      else if (value) value = { ...value, ...one.after };
    }
    return value && valueOf(kind, value);
  }

  /** Puts one entry on the screens as it should be, and sends nothing. */
  draw(kind: Kind, id: string): void {
    const table = TABLE[kind];
    let value = this.#wanted(kind, id) as Fields | null;
    // Its list is not here yet, or no longer. The outbox still has the task.
    if (kind === 'task' && value && !this.holds('list', String(value.list)))
      value = null;
    if (!value) {
      const isUsed =
        kind === 'list' &&
        this.db.prepare('SELECT 1 FROM tasks WHERE list = ?').get(id);
      if (!isUsed) this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      return;
    }
    const at = this.#now().getTime();
    const names = namesOf(kind).filter((name) => name !== 'trash');
    const old = this.#row(kind, id);
    const { trash, ...fields } = value;
    if (old && namesOf(kind).every((name) => old[name] === value[name])) return;
    const trashed = {
      deletion: trash,
      deleted_at: trash === null ? null : at,
      deleted_on: trash === null ? null : this.daysUsed(),
    };
    const row = { ...fields, ...trashed, id, at };
    const columns = [...names, 'deletion', 'deleted_at', 'deleted_on'];
    if (old) {
      this.db
        .prepare(
          `UPDATE ${table} SET ${columns
            .map((name) => `"${name}" = @${name}`)
            .join(', ')}, changed_at = @at WHERE id = @id`
        )
        .run(row);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO ${table} (id, position, created_at, changed_at, ${columns
          .map((name) => `"${name}"`)
          .join(', ')})
         VALUES (@id, (SELECT coalesce(max(position), -1) + 1 FROM ${table}),
          @at, @at, ${columns.map((name) => `@${name}`).join(', ')})`
      )
      .run(row);
  }

  get revision(): number {
    return Number(meta(this.db, 'revision') ?? -1);
  }
}
