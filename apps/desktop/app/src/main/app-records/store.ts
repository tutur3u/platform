import { createHash, randomUUID } from 'node:crypto';
import type {
  Added,
  Change,
  Fields,
  Kept,
  RecordApp,
  Sent,
  Value,
} from '../../shared/app-records/changes.ts';
import { Changed } from '../this-mac/apps/entries.ts';
import { type Db, meta, setMeta } from '../this-mac/database.ts';
import { isId, NotAllowed } from '../this-mac/fields.ts';
import { StorageRefused } from '../this-mac/guarded-store.ts';
import { StoreFull } from '../this-mac/leaf.ts';
import { localDate } from '../this-mac/store.ts';
import type { RecordKind, RecordPart, RecordReader } from './part.ts';
import { appTables, isName, versionOf } from './tables.ts';

/** In one save, and in the whole file. */
export const MOST = { changes: 5_000, text: 16_000_000, bytes: 400_000_000 };
/** Days of use in which the trash holds an entry. */
const TRASH_DAYS = 30;
const WEEK = 7;
/** What a page sees of every entry. */
const SHARED = ['id', 'created_at', 'changed_at', 'deleted_at', 'revision'];

/** Where records belong. Only the main process says it, never a page. */
export type Where =
  | { is: 'mac' }
  | { is: 'workspace'; account: string; workspace: string };

/** Who asks. A page may not do everything that the app itself does. */
export type By = 'page' | 'main';

/** What left the trash for good. `note` is what its kind wanted to keep. */
export type Gone = { id: string; kind: string; note: string; at: number };
/** Every entry of an app, those in the trash too, and what has gone. */
export type Everything = { rows: Fields[]; gone: Gone[] };

/** Over all places. */
export type Count = { entries: number; trash: number };

export type RecordStoreOptions = {
  now(): Date;
  parts: readonly RecordPart[];
  /** False: there is nothing to copy yet. */
  copy(kind: 'daily' | 'weekly' | 'format'): boolean;
  copyFailed(error: unknown): void;
  /** How large the file may get. `MOST.bytes`, except in a test. */
  mostBytes?: number;
};

type Row = Kept & Fields;
/** An entry on its way out of the trash. */
type Leaving = { kind: RecordKind; row: Row & { place: string } };
type Entry = [kind: string, id: string, did: Change['do'], revision: number];

const quoted = (names: readonly string[]) =>
  names.map((name) => `"${name}"`).join(', ');
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isValue = (value: unknown): value is Value =>
  value === null || typeof value === 'string' || Number.isSafeInteger(value);

/** Exactly these, whatever their order. */
function sameNames(value: object, names: readonly string[]): boolean {
  const given = Object.keys(value);
  return (
    given.length === names.length && names.every((name) => given.includes(name))
  );
}

/** The records of all apps in one open file. Every save is one step. */
export class RecordStore {
  readonly db: Db;
  readonly #options: RecordStoreOptions;
  /** For which place the tables of an app show their rows now. */
  readonly #shows = new Map<string, string>();
  readonly #reads = new Map<string, ReturnType<Db['prepare']>>();

  constructor(db: Db, options: RecordStoreOptions) {
    this.db = db;
    this.#options = options;
    this.#countDay();
  }

  part(app: RecordApp): RecordPart {
    const part = this.#options.parts.find((one) => one.app === app);
    if (!part) throw new Error('No part for this app');
    return part;
  }

  /** `none`: it gets its tables with its first entry. */
  stateOf(app: RecordApp): 'none' | 'ready' | 'too-new' {
    const version = versionOf(this.db, app);
    if (version === 0) return 'none';
    return version > this.part(app).steps.length ? 'too-new' : 'ready';
  }

  /** The tables of an app as this version of Tuturuuu has them. */
  update(app: RecordApp): void {
    const { steps } = this.part(app);
    const version = versionOf(this.db, app);
    if (version === 0 || version >= steps.length) return;
    this.#copy('format');
    this.db.transaction(() => this.#take(app))();
    this.#shows.clear();
  }

  /**
   * Before every copy of this file, whoever makes it. A copy makes each index
   * again, and SQLite then looks for its table by the name alone. It must not
   * find a view of `#show`. The next question makes them again.
   */
  hideViews(): void {
    this.#shows.clear();
    for (const { kinds } of this.#options.parts)
      for (const { table } of kinds)
        this.db.exec(`DROP VIEW IF EXISTS temp.${table}`);
  }
  #copy(kind: 'daily' | 'weekly' | 'format'): boolean {
    this.hideViews();
    return this.#options.copy(kind);
  }

  /** The steps that this file has not taken yet. Inside a transaction. */
  #take(app: RecordApp): void {
    const { steps, kinds } = this.part(app);
    const version = versionOf(this.db, app);
    for (const step of steps.slice(version)) this.db.exec(step);
    const tables = kinds.map(({ table }) => table);
    for (const { table, columns } of kinds) {
      const found = this.db
        .prepare('SELECT name FROM pragma_table_info(?)')
        .pluck()
        .all(table) as string[];
      // A mistake in a part shows in its first test, not in somebody's data.
      const want = [...SHARED, 'deleted_on', 'place', ...columns];
      if (!table.startsWith(`${app}_`) || !isName(table))
        throw new Error(`Not a table of ${app}: ${table}`);
      if (!sameNames(Object.fromEntries(found.map((name) => [name, 0])), want))
        throw new Error(`Other columns than its kind: ${table}`);
    }
    setMeta(this.db, `part.${app}`, steps.length);
    const all = new Set([...appTables(this.db), ...tables]);
    setMeta(this.db, 'tables', [...all].join(' '));
  }

  #placeOf(where: Where): string | null {
    const [account, workspace] =
      where.is === 'mac' ? ['', ''] : [where.account, where.workspace];
    if (where.is === 'workspace' && (!account || !workspace))
      throw new Error('A workspace needs an account');
    const id = this.db
      .prepare(
        'SELECT id FROM places WHERE kind = ? AND account = ? AND workspace = ?'
      )
      .pluck()
      .get(where.is, account, workspace) as string | undefined;
    return id ?? null;
  }
  #placeToWrite(where: Where): string {
    const known = this.#placeOf(where);
    if (known) return known;
    const id = randomUUID();
    const [account, workspace] =
      where.is === 'mac' ? ['', ''] : [where.account, where.workspace];
    this.db
      .prepare('INSERT INTO places VALUES (?, ?, ?, ?)')
      .run(id, where.is, account, workspace);
    return id;
  }

  /**
   * From here on, the names of the app's tables mean the rows of this place
   * alone. So a question of an app can't forget the place, or reach another.
   */
  #show(app: RecordApp, place: string | null): void {
    const now = place ?? 'none';
    if (this.#shows.get(app) === now) return;
    if (place !== null && !isId(place)) throw new Error('Not a place');
    // If this fails, the next question starts here again. Without a view, its
    // name would mean the rows of every place.
    this.#shows.delete(app);
    for (const { table, columns, inside = [] } of this.part(app).kinds) {
      const open = columns.filter((name) => !inside.includes(name));
      this.db.exec(
        `DROP VIEW IF EXISTS temp.${table};
         CREATE TEMP VIEW ${table} AS SELECT ${quoted([...SHARED, ...open])}
         FROM main.${table} WHERE ${place === null ? '0' : `place = '${place}'`};`
      );
    }
    this.#shows.set(app, now);
  }

  /** Only reads, and only what `#show` has set. */
  #reader(app: RecordApp): RecordReader {
    const ready = (sql: string) => {
      const known = this.#reads.get(`${app} ${sql}`);
      if (known) return known;
      const others = this.#options.parts
        .filter((part) => part.app !== app)
        .flatMap(({ kinds }) => kinds.map(({ table }) => table));
      const closed = ['main', 'meta', 'places', 'saves', 'gone', 'days'];
      const words = new Set(sql.toLowerCase().match(/[a-z_]+/g) ?? []);
      const made = this.db.prepare(sql);
      if (
        !made.readonly ||
        !made.reader ||
        [...closed, ...others].some((name) => words.has(name))
      )
        throw new Error(`Not a question about ${app}`);
      this.#reads.set(`${app} ${sql}`, made);
      return made;
    };
    return {
      get: (sql, ...values) => ready(sql).get(...values) as Fields | undefined,
      all: (sql, ...values) => ready(sql).all(...values) as Fields[],
    };
  }

  read(
    where: Where,
    app: RecordApp,
    name: string,
    given: Record<string, unknown>
  ): unknown {
    const { reads } = this.part(app);
    const read = Object.hasOwn(reads, name) ? reads[name] : undefined;
    if (!read || !sameNames(given, read.fields))
      throw new NotAllowed('name', 'not a question');
    const state = this.stateOf(app);
    if (state === 'too-new') throw new Error('Too new');
    if (state === 'none') return read.empty;
    this.#show(app, this.#placeOf(where));
    return read.run(this.#reader(app), given);
  }

  /** The whole row, with what no page gets. For the app itself. */
  row(where: Where, app: RecordApp, kind: string, id: string): Row | null {
    if (this.stateOf(app) !== 'ready') return null;
    return this.#row(this.#kind(app, kind), this.#placeOf(where), id);
  }

  count(app: RecordApp): Count {
    const all = { entries: 0, trash: 0 };
    if (this.stateOf(app) !== 'ready') return all;
    for (const { table } of this.part(app).kinds) {
      const { entries, trash } = this.db
        .prepare(
          `SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS entries,
           count(deleted_at) AS trash FROM main.${table}`
        )
        .get() as Count;
      all.entries += entries;
      all.trash += trash;
    }
    return all;
  }

  /**
   * In every place, also those that are not open. For whoever clears away what
   * nobody needs: it is never shown to anybody.
   */
  everything(app: RecordApp, name: string): Everything {
    const { table } = this.#kind(app, name);
    const gone = this.db.prepare(
      'SELECT id, kind, note, at FROM gone WHERE app = ? AND kind = ? ORDER BY at, id'
    );
    return {
      rows: this.db.prepare(`SELECT * FROM main.${table}`).all() as Fields[],
      gone: gone.all(app, name) as Gone[],
    };
  }

  /**
   * One save. The same request again changes nothing and gives the same entries,
   * as they are now. It is known by its ID and by what stands in it.
   */
  save(
    where: Where,
    app: RecordApp,
    request: unknown,
    sent: unknown,
    by: By
  ): Kept[] {
    if (!isId(request) || request[14] !== '4')
      throw new NotAllowed('request', 'not a random ID');
    if (!Array.isArray(sent) || sent.length === 0)
      throw new NotAllowed('changes', 'nothing to save');
    if (sent.length > MOST.changes) throw new StoreFull('Too many changes');
    const text = JSON.stringify(sent);
    if (text.length > MOST.text) throw new StoreFull('Too much in one save');
    if (this.stateOf(app) === 'too-new') throw new Error('Too new');
    const content = createHash('sha256').update(text).digest('hex');
    const now = this.#options.now();
    const isCopied = this.#dailyCopy(localDate(now));
    this.#countDay();
    // Never without a copy from today: this deletes for good. It counts also if
    // the save is refused, or a full file could never get smaller.
    if (isCopied) this.db.transaction(() => this.#emptyTrash(now.getTime()))();
    try {
      return this.db.transaction(() => {
        this.db.pragma('defer_foreign_keys = 1');
        if (versionOf(this.db, app) === 0) this.#take(app);
        const place = this.#placeToWrite(where);
        this.#show(app, place);
        const before = this.#saved(place, app, request, content);
        if (before) return before;
        const entries: Entry[] = [];
        for (const change of sent)
          entries.push(
            this.#apply(app, place, change, entries, now.getTime(), by)
          );
        this.db
          .prepare(
            `INSERT INTO saves (operation, place, app, request, content, entries, at, day)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            ...[randomUUID(), place, app, request, content],
            ...[JSON.stringify(entries), now.getTime(), this.#daysUsed()]
          );
        // Whoever only deletes is on the way to a smaller file. To take that back
        // adds nothing, as the entry is still in the file.
        const { mostBytes = MOST.bytes } = this.#options;
        const addsNothing = entries.every(
          ([, , did]) => did === 'remove' || did === 'bringBack'
        );
        if (!addsNothing && this.#bytes() > mostBytes)
          throw new StoreFull('The file is full');
        return this.#answer(app, place, entries);
      })();
    } catch (error) {
      // What the names of the tables mean was taken back as well.
      this.#shows.clear();
      this.#reads.clear();
      throw error;
    }
  }

  #saved(place: string, app: RecordApp, request: string, content: string) {
    const known = this.db
      .prepare(
        'SELECT content, entries FROM saves WHERE place = ? AND app = ? AND request = ?'
      )
      .get(place, app, request) as
      | { content: string; entries: string }
      | undefined;
    if (!known) return null;
    if (known.content !== content)
      throw new NotAllowed('request', 'used for something else');
    return this.#answer(app, place, JSON.parse(known.entries) as Entry[]);
  }

  /** One entry of the answer for each change. Without what is gone for good. */
  #answer(app: RecordApp, place: string, entries: readonly Entry[]): Kept[] {
    return entries.flatMap(([name, id]) => {
      const kind = this.#kind(app, name);
      const row = this.#row(kind, place, id);
      return row ? [this.#toPage(kind, row)] : [];
    });
  }

  #kind(app: RecordApp, name: unknown): RecordKind {
    const kind = this.part(app).kinds.find((one) => one.kind === name);
    if (!kind) throw new NotAllowed('kind', 'not there');
    return kind;
  }

  #row({ table }: RecordKind, place: string | null, id: string): Row | null {
    const row = this.db
      .prepare(`SELECT * FROM main.${table} WHERE id = ? AND place = ?`)
      .get(id, place) as Row | undefined;
    return row ?? null;
  }

  #toPage({ columns, inside = [], out }: RecordKind, row: Row): Kept {
    const own = Object.fromEntries(
      columns.map((name) => [name, row[name] ?? null])
    );
    const shown = out ? out(own) : own;
    const open = Object.entries(shown).filter(
      ([name]) => !inside.includes(name)
    );
    const shared = Object.fromEntries(
      SHARED.map((name) => [name, row[name] ?? null])
    );
    return { ...Object.fromEntries(open), ...shared } as Kept;
  }

  #apply(
    app: RecordApp,
    place: string,
    change: unknown,
    done: readonly Entry[],
    at: number,
    by: By
  ): Entry {
    if (!isObject(change)) throw new NotAllowed('changes', 'not a change');
    const names = {
      add: ['do', 'kind', 'fields'],
      change: ['do', 'kind', 'id', 'fields', 'seen'],
      remove: ['do', 'kind', 'id', 'seen'],
      bringBack: ['do', 'kind', 'id'],
    };
    const what = change.do as Change['do'];
    // A list with one word in it would find the name as well.
    const isKnown = typeof what === 'string' && Object.hasOwn(names, what);
    if (!isKnown || !sameNames(change, names[what]))
      throw new NotAllowed('changes', 'not a change');
    const kind = this.#kind(app, change.kind);
    const db = this.#reader(app);
    if (what === 'add') {
      if (kind.adds === 'main' && by !== 'main')
        throw new NotAllowed('kind', 'only the app adds it');
      const id = randomUUID();
      const given = this.#given(kind, change.fields, done, by, null);
      const checked = kind.check(given, db, id, null);
      const fields = this.#checked(app, kind, place, checked);
      this.#write(
        `INSERT INTO main.${kind.table}
         (${quoted([...SHARED, 'place', ...kind.columns])})
         VALUES (${Array.from({ length: SHARED.length + 1 + kind.columns.length }, () => '?').join(', ')})`,
        [id, at, at, null, 1, place, ...fields]
      );
      return [kind.kind, id, what, 1];
    }
    if (kind.may !== 'all') throw new NotAllowed('kind', 'stays as it is');
    const id = isId(change.id) ? change.id : '';
    const row = this.#row(kind, place, id);
    if (!row || (row.deleted_at === null) === (what === 'bringBack'))
      throw new NotAllowed('id', 'not there');
    if (what !== 'bringBack' && change.seen !== row.revision)
      throw new Changed('Changed since');
    const revision = row.revision + 1;
    const set = (columns: readonly string[], values: readonly Value[]) =>
      this.#write(
        `UPDATE main.${kind.table}
         SET ${[...columns, 'changed_at', 'revision'].map((name) => `"${name}" = ?`).join(', ')}
         WHERE id = ? AND place = ?`,
        [...values, at, revision, id, place]
      );
    if (what === 'remove') {
      kind.mayRemove?.(id, db);
      set(['deleted_at', 'deleted_on'], [at, this.#daysUsed()]);
      return [kind.kind, id, what, revision];
    }
    const own = Object.fromEntries(
      kind.columns.map((name) => [name, row[name] ?? null])
    );
    const given =
      what === 'change'
        ? this.#given(kind, change.fields, done, by, row)
        : { ...own, ...kind.out?.(own) };
    const checked = kind.check(given, db, id, row);
    const fields = this.#checked(app, kind, place, checked);
    if (what === 'change') set(kind.columns, fields);
    else
      set(
        [...kind.columns, 'deleted_at', 'deleted_on'],
        [...fields, null, null]
      );
    return [kind.kind, id, what, revision];
  }

  /** What was sent, whole: with the IDs of this save and what no page sends. */
  #given(
    { columns, inside = [] }: RecordKind,
    sent: unknown,
    done: readonly Entry[],
    by: By,
    row: Row | null
  ): Fields {
    const kept = by === 'page' ? inside : [];
    const open = columns.filter((name) => !kept.includes(name));
    if (!isObject(sent) || !sameNames(sent, open))
      throw new NotAllowed('fields', 'not those of this kind');
    const fields: Fields = Object.fromEntries(
      kept.map((name) => [name, row?.[name] ?? null])
    );
    for (const [name, value] of Object.entries(sent as Sent)) {
      if (isValue(value)) fields[name] = value;
      else fields[name] = this.#added(name, value, done);
    }
    return fields;
  }
  #added(name: string, value: Added, done: readonly Entry[]): string {
    const entry =
      isObject(value) && sameNames(value, ['added'])
        ? done[Number(value.added)]
        : undefined;
    if (entry?.[2] !== 'add') throw new NotAllowed(name, 'not a value');
    return entry[1];
  }

  /** In the order of the columns. What an app gives back is looked at as well. */
  #checked(
    app: RecordApp,
    kind: RecordKind,
    place: string,
    fields: Fields
  ): Value[] {
    if (!sameNames(fields, kind.columns))
      throw new Error(`Other fields than those of ${kind.kind}`);
    for (const [column, name] of Object.entries(kind.points ?? {})) {
      const id = fields[column] ?? null;
      if (id !== null && !this.#row(this.#kind(app, name), place, String(id)))
        throw new NotAllowed(column, 'not there');
    }
    return kind.columns.map((name) => {
      const value = fields[name];
      if (!isValue(value)) throw new NotAllowed(name, 'not a value');
      return value;
    });
  }

  #write(sql: string, values: readonly Value[]): void {
    if (this.db.prepare(sql).run(...values).changes !== 1)
      throw new Error('Not exactly one entry');
  }

  #bytes(): number {
    const [pages, free, size] = [
      'page_count',
      'freelist_count',
      'page_size',
    ].map((name) => Number(this.db.pragma(name, { simple: true })));
    return ((pages ?? 0) - (free ?? 0)) * (size ?? 0);
  }

  /** Each date counts once, however the clock jumps. */
  #countDay(): void {
    this.db
      .prepare('INSERT INTO days VALUES (?) ON CONFLICT DO NOTHING')
      .run(localDate(this.#options.now()));
  }
  #daysUsed(): number {
    return Number(this.db.prepare('SELECT count(*) FROM days').pluck().get());
  }

  /** The last try of a copy failed, for example because the disk is full. */
  get isWithoutCopy(): boolean {
    return this.#isWithoutCopy;
  }
  #isWithoutCopy = false;

  /** True if today's copy exists. Only the date of the last one counts. */
  #dailyCopy(today: string): boolean {
    const copied = this.#copyToday(today);
    this.#isWithoutCopy = copied === 'failed';
    return copied === 'copied';
  }
  /** 'nothing': before the first entry there is nothing to copy yet. */
  #copyToday(today: string): 'copied' | 'nothing' | 'failed' {
    if (meta(this.db, 'copied_on') === today) return 'copied';
    const count = Number(meta(this.db, 'daily_copies')) || 0;
    try {
      const kind = (count + 1) % WEEK === 0 ? 'weekly' : 'daily';
      if (!this.#copy(kind)) return 'nothing';
    } catch (error) {
      // Not a copy that failed: nothing here may be written any more.
      if (error instanceof StorageRefused) throw error;
      this.#options.copyFailed(error);
      return 'failed';
    }
    this.db.transaction(() => {
      setMeta(this.db, 'copied_on', today);
      setMeta(this.db, 'daily_copies', count + 1);
    })();
    return 'copied';
  }

  /** The IDs of what is in the trash of this place. */
  trash(where: Where, app: RecordApp): string[] {
    if (this.stateOf(app) !== 'ready') return [];
    return this.#inTrash(where, app).map(({ row }) => row.id);
  }

  /**
   * The person said so, about these entries. It waits for no day and makes no
   * copy first: a full disk may have no room for one. The answer is how many
   * stay, because others still point to them.
   */
  deleteForGood(where: Where, app: RecordApp, ids: readonly string[]): number {
    if (this.stateOf(app) !== 'ready') throw new Error('Nothing is here');
    const meant = new Set(ids);
    return this.db.transaction(() => {
      const all = this.#inTrash(where, app);
      const rows = all.filter(({ row }) => meant.has(row.id));
      return this.#leave(app, rows, this.#options.now().getTime());
    })();
  }

  #inTrash(where: Where, app: RecordApp): Leaving[] {
    const place = this.#placeOf(where);
    return this.part(app).kinds.flatMap((kind) => {
      const found = this.db.prepare(
        `SELECT * FROM main.${kind.table}
         WHERE place = ? AND deleted_at IS NOT NULL`
      );
      const rows = found.all(place) as Leaving['row'][];
      return rows.map((row) => ({ kind, row }));
    });
  }

  /**
   * Of every place, and of each app whose part fits this version. A save on this
   * Mac is forgotten as late: nobody repeats it any more. One in a workspace
   * stays, because it may not be in the cloud yet.
   */
  #emptyTrash(at: number): void {
    const until = this.#daysUsed() - TRASH_DAYS;
    if (until <= 0) return;
    this.db
      .prepare(
        `DELETE FROM saves WHERE day <= ?
         AND place IN (SELECT id FROM places WHERE kind = 'mac')`
      )
      .run(until);
    for (const { app, kinds, steps } of this.#options.parts) {
      if (versionOf(this.db, app) !== steps.length) continue;
      const rows = kinds.flatMap((kind) =>
        (
          this.db
            .prepare(`SELECT * FROM main.${kind.table} WHERE deleted_on <= ?`)
            .all(until) as Leaving['row'][]
        ).map((row) => ({ kind, row }))
      );
      this.#leave(app, rows, at);
    }
  }

  /**
   * These go for good. An entry that another one still points to stays until
   * that one goes. The answer is how many stay.
   */
  #leave(app: RecordApp, rows: readonly Leaving[], at: number): number {
    const note = this.db.prepare('INSERT INTO gone VALUES (?, ?, ?, ?, ?, ?)');
    let left = rows;
    for (let before = -1; left.length !== before;) {
      before = left.length;
      left = left.filter(({ kind, row }) => {
        try {
          this.db
            .prepare(`DELETE FROM main.${kind.table} WHERE id = ?`)
            .run(row.id);
        } catch (error) {
          const { code = '' } = error as { code?: string };
          if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY') return true;
          throw error;
        }
        const kept = kind.leaves?.(row) ?? '';
        note.run(row.id, row.place, app, kind.kind, kept, at);
        return false;
      });
    }
    return left.length;
  }
}
