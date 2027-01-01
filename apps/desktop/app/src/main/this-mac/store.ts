import { StorageRefused } from './guarded-store.ts';
import { randomUUID } from 'node:crypto';
import { backWithin, removeWithin } from './apps/entries.ts';
import { keepsIn, noteErased, withLists, withVersions } from './apps/kinds.ts';
import { APPS } from './apps/list.ts';
import { trimVersions, versionBytes } from './apps/version-room.ts';
import {
  addTable,
  type Db,
  entryTables,
  hasTable,
  meta,
  setMeta,
} from './database.ts';
import {
  type ContactFields,
  contactFields,
  type EventFields,
  eventFields,
  type ListFields,
  listFields,
  NotAllowed,
  type NoteFields,
  noteFields,
  sameName,
  type TaskFields,
  taskFields,
} from './fields.ts';
import { localDate } from './first-lists.ts';
import { StoreFull } from './leaf.ts';
import { comeBack, followList, takeAlong } from './subtasks.ts';
/**
 * One place holds this much, the trash included. Never lower these. Only
 * `lists` counts what is in use; `keptLists` and `listIds` count everything, so
 * that an own export always fits into the import.
 */
export const MOST = {
  entries: 200_000,
  bytes: 200_000_000,
  lists: 1_000,
  keptLists: 10_000,
  listIds: 100_000,
};
const WARN_AT = 0.8;
/** On this many different days of use, the trash still holds an entry. */
const TRASH_DAYS = 30;
const WEEK = 7;

export type Kind = 'list' | 'task' | 'event' | 'note' | 'contact';
/** Where each kind is kept. In this order they go into an export. */
export const TABLE = {
  list: 'lists',
  task: 'tasks',
  event: 'events',
  note: 'notes',
  contact: 'contacts',
} as const;

export type Kept = {
  id: string;
  created_at: number;
  changed_at: number;
  deleted_at: number | null;
  state: 'here' | 'moved';
};
export type List = Kept & ListFields & { position: number };
export type Task = Kept & TaskFields & { position: number };
export type Event = Kept & EventFields;
export type Note = Kept & NoteFields;
export type Contact = Kept & ContactFields;
export type Fields = {
  list: ListFields;
  task: TaskFields;
  event: EventFields;
  note: NoteFields;
  contact: ContactFields;
};
type Entry = {
  list: List;
  task: Task;
  event: Event;
  note: Note;
  contact: Contact;
};

export const COLUMNS = {
  list: ['name', 'status', 'colour'],
  task: [
    'name',
    'description',
    'list',
    'priority',
    'start',
    'end',
    'completed',
  ],
  event: [
    'title',
    'description',
    'colour',
    'location',
    'first',
    'last',
    'start',
    'end',
    'zone',
  ],
  note: ['title', 'content', 'archived'],
  contact: [
    'name',
    'company',
    'phones',
    'emails',
    'birthday',
    'address',
    'note',
  ],
} as const;
/** Kept as well, but made from the others each time. No export has them. */
const MADE: Partial<Record<Kind, readonly string[]>> = { note: ['text'] };
const kept = (kind: Kind): string[] => [
  ...COLUMNS[kind],
  ...(MADE[kind] ?? []),
];
const CHECK = {
  list: listFields,
  task: taskFields,
  event: eventFields,
  note: noteFields,
  contact: contactFields,
};

export { StoreFull };

export type StoreOptions = {
  now(): Date;
  /** The names of the two first lists, in the person's language. */
  names: { todo: string; done: string };
  /**
   * Copies the database. False: it has no entries, so there is no copy. Before
   * a new format there is always one, or it throws.
   */
  copy(kind: 'daily' | 'weekly' | 'format'): boolean;
  /** The daily copy failed. The change is saved all the same. */
  copyFailed(error: unknown): void;
};

export { firstLists, localDate } from './first-lists.ts';

/** Everything a person keeps in the open place. Every change is one step. */
export class Store {
  readonly db: Db;
  readonly #options: StoreOptions;
  readonly #ready = new Map<string, ReturnType<Db['prepare']>>();

  constructor(db: Db, options: StoreOptions) {
    this.db = db;
    this.#options = options;
    this.#countDay();
  }

  /**
   * For what runs once for each entry. Made anew every time, the commands of
   * a large import took several gigabytes.
   */
  again(sql: string): ReturnType<Db['prepare']> {
    const known = this.#ready.get(sql);
    if (known) return known;
    const made = this.db.prepare(sql);
    this.#ready.set(sql, made);
    return made;
  }

  lists(): List[] {
    return this.db
      .prepare(
        `SELECT * FROM lists WHERE deleted_at IS NULL AND state = 'here'
         ORDER BY position, created_at, id`
      )
      .all() as List[];
  }

  tasks(list: string): Task[] {
    return this.db
      .prepare(
        `SELECT * FROM tasks WHERE list = ? AND deleted_at IS NULL AND state = 'here'
         ORDER BY position, created_at, id`
      )
      .all(list) as Task[];
  }

  /**
   * Events that touch a range of time. The dates are for the ones all day,
   * which have no time; the last date belongs to the range.
   */
  events(range: {
    from: number;
    to: number;
    first: string;
    last: string;
  }): Event[] {
    return this.db
      .prepare(
        `SELECT * FROM events WHERE deleted_at IS NULL AND state = 'here'
         AND ((start < @to AND "end" > @from) OR (first <= @last AND last >= @first))
         ORDER BY start, first, created_at, id`
      )
      .all(range) as Event[];
  }

  /** False until the first one of its kind, for those of a later format. */
  has(kind: Kind): boolean {
    return this.hasTable(TABLE[kind]);
  }
  hasTable(table: string): boolean {
    return hasTable(this.db, table);
  }

  read<K extends Kind>(kind: K, id: string): Entry[K] | null {
    if (!this.has(kind)) return null;
    const row = this.again(
      `SELECT * FROM ${TABLE[kind]} WHERE id = ? AND state = 'here'`
    ).get(id);
    return (row as Entry[K] | undefined) ?? null;
  }

  trash() {
    const of = <K extends Kind>(kind: K): Entry[K][] =>
      this.has(kind)
        ? (this.db
            .prepare(
              `SELECT * FROM ${TABLE[kind]} WHERE deleted_at IS NOT NULL AND state = 'here'
               ORDER BY deleted_at DESC, id`
            )
            .all() as Entry[K][])
        : [];
    return {
      lists: of('list'),
      tasks: of('task'),
      events: of('event'),
      notes: of('note'),
      contacts: of('contact'),
    };
  }

  #totals() {
    return this.db.prepare('SELECT entries, bytes FROM totals').get() as {
      entries: number;
      bytes: number;
    };
  }
  used(): { entries: number; bytes: number; nearlyFull: boolean } {
    const { entries, bytes } = this.#totals();
    const most = MOST.bytes * WARN_AT;
    // Earlier versions make room by themselves, so they are no reason to warn.
    const nearlyFull =
      entries >= MOST.entries * WARN_AT ||
      (bytes >= most && bytes - versionBytes(this, withVersions(this)) >= most);
    return { entries, bytes, nearlyFull };
  }

  /** Every entry outside the trash, for other programs. */
  all<K extends Kind>(kind: K): Entry[K][] {
    if (!this.has(kind)) return [];
    return this.db
      .prepare(
        `SELECT * FROM ${TABLE[kind]} WHERE deleted_at IS NULL AND state = 'here'
         ORDER BY created_at, id`
      )
      .all() as Entry[K][];
  }

  /** When the oldest entry that is still here was written. */
  firstEntry(): number | null {
    return this.db
      .prepare(
        `SELECT min(created_at) FROM (${entryTables(this.db)
          .map((table) => `SELECT created_at FROM ${table}`)
          .join(' UNION ALL ')})`
      )
      .pluck()
      .get() as number | null;
  }

  /** When a person last changed or deleted something here. */
  lastChange(): number | null {
    return this.db
      .prepare(
        `SELECT max(at) FROM (${entryTables(this.db)
          .map(
            (table) =>
              `SELECT max(max(changed_at), max(coalesce(deleted_at, 0))) AS at FROM ${table}`
          )
          .join(' UNION ALL ')})`
      )
      .pluck()
      .get() as number | null;
  }

  add<K extends Kind>(
    kind: K,
    given: Record<string, unknown>,
    id: string = randomUUID()
  ): Entry[K] {
    // Refused first, so that a mistake makes no copy and no new format.
    this.#allowed(kind, given);
    return this.writeNew((at) => this.addWithin(kind, given, id, at));
  }
  /** The same, inside a step that is under way. */
  addWithin<K extends Kind>(
    kind: K,
    given: Record<string, unknown>,
    id: string,
    at: number
  ): Entry[K] {
    this.makeRoom(kind);
    this.insert(kind, id, this.#allowed(kind, given), at);
    return this.read(kind, id) as Entry[K];
  }

  /** Changes the given fields only; the others stay as they are. */
  change<K extends Kind>(
    kind: K,
    id: string,
    given: Record<string, unknown>
  ): Entry[K] {
    return this.write((at) => {
      const old = this.#active(kind, id);
      const fields = this.#allowed(kind, { ...old, ...given }, id);
      const set = kept(kind)
        .map((name) => `"${name}" = @${name}`)
        .join(', ');
      this.db
        .prepare(
          `UPDATE ${TABLE[kind]} SET ${set}, changed_at = @at WHERE id = @id`
        )
        .run({ ...fields, at, id });
      if (kind === 'task')
        followList(this, id, (old as Task).list, fields as TaskFields, at);
      return this.read(kind, id) as Entry[K];
    });
  }

  /** A list or task goes to a place among the others, counted from 0. */
  place(kind: 'list' | 'task', id: string, index: number): void {
    this.write((at) => {
      const row = this.#active(kind, id);
      const all =
        kind === 'list' ? this.lists() : this.tasks((row as Task).list);
      const others = all.filter((one) => one.id !== id);
      others.splice(Math.max(0, Math.trunc(index) || 0), 0, row as never);
      const move = this.db.prepare(
        `UPDATE ${TABLE[kind]} SET position = ?, changed_at = ? WHERE id = ? AND position <> ?`
      );
      others.forEach((one, position) => {
        move.run(position, at, one.id, position);
      });
    });
  }

  /**
   * Into the trash. A list takes its tasks along, and a task its subtasks, as
   * one step. Returns how many those were.
   */
  remove(kind: Kind, id: string): number {
    return this.write((at) => {
      this.#active(kind, id);
      const deletion = randomUUID();
      this.#toTrash(TABLE[kind], 'id', id, deletion, at);
      if (kind === 'task') return takeAlong(this, deletion, at);
      if (kind !== 'list') return 0;
      const inside = this.#toTrash('tasks', 'list', id, deletion, at);
      const tasks = inside + takeAlong(this, deletion, at);
      for (const [one, column] of withLists(this)) {
        const inIt = this.db
          .prepare(
            `SELECT id FROM ${one.table} WHERE "${column}" = ? AND deleted_at IS NULL AND state = 'here'`
          )
          .pluck()
          .all(id) as string[];
        for (const which of inIt) removeWithin(this, one, which, deletion, at);
      }
      // New tasks always need a list to go into.
      this.listFor('', at);
      return tasks;
    });
  }

  /**
   * Also "Undo". What was deleted together with it comes back too. Returns how
   * many lost their parent, because that one stays in the trash.
   */
  bringBack(kind: Kind, id: string): number {
    return this.write((at) => {
      const row = this.#row(kind, id);
      if (row.deleted_at === null) return 0;
      this.fromTrash(kind, id, at);
      if (kind === 'task') return comeBack(this, kind, id, row.deletion, at);
      if (kind !== 'list') return 0;
      this.db
        .prepare(
          `UPDATE tasks SET deleted_at = NULL, deleted_on = NULL, deletion = NULL, changed_at = ?
           WHERE list = ? AND deletion = ? AND state = 'here'`
        )
        .run(at, id, row.deletion);
      for (const [one, column] of withLists(this)) {
        const inIt = this.db
          .prepare(
            `SELECT id FROM ${one.table} WHERE "${column}" = ? AND deletion = ? AND state = 'here'`
          )
          .pluck()
          .all(id, row.deletion) as string[];
        for (const which of inIt) backWithin(this, one, which, at);
      }
      return comeBack(this, kind, id, row.deletion, at);
    });
  }

  /** Copies and files aside may still hold them. */
  emptyTrash(): void {
    this.write(() => this.#forget('deleted_at IS NOT NULL'));
  }

  // The following are for this class and the import, inside one `write`.

  /** A copy has to exist already, because this changes the file's format. */
  makeRoom(kind: Kind): void {
    this.makeTable(TABLE[kind]);
  }
  makeTable(table: string): void {
    addTable(this.db, table);
  }

  /** One step on the disk, after the daily copy and the clean-up of the day. */
  write<T>(change: (at: number) => T): T {
    return this.#step(this.#begin(), change);
  }

  /**
   * The same for a change that may make a new table. The file as it is goes
   * into a copy before it gets one: the change is taken back at its end, and
   * done again after the copy. So whatever refuses it leaves no copy. It may
   * run twice, so it writes only into this file and changes nothing else.
   */
  writeNew<T>(change: (at: number) => T): T {
    const start = this.#begin();
    const before = this.#tables();
    const isNew = new Error('It makes a new table');
    try {
      return this.#step(start, change, () => {
        if (this.#tables() !== before) throw isNew;
      });
    } catch (error) {
      if (error !== isNew) throw error;
    }
    this.#options.copy('format');
    return this.#step(start, change);
  }

  #tables(): number {
    return this.again(`SELECT count(*) FROM sqlite_schema WHERE type = 'table'`)
      .pluck()
      .get() as number;
  }
  #begin(): { now: Date; copied: boolean } {
    const now = this.#options.now();
    const copied = this.#dailyCopy(localDate(now));
    this.#countDay(now);
    return { now, copied };
  }

  /** If `last` throws, nothing of it stays. */
  #step<T>(
    { now, copied }: { now: Date; copied: boolean },
    change: (at: number) => T,
    last?: () => void
  ): T {
    return this.db.transaction(() => {
      // Never without a copy from today: this deletes for good.
      if (copied) {
        const days = this.daysUsed() - TRASH_DAYS;
        this.#forget('deleted_on IS NOT NULL AND deleted_on <= ?', days);
      }
      const result = change(now.getTime());
      // Earlier versions never take the room that something new needs.
      const over = this.#totals().bytes - MOST.bytes;
      if (over > 0) {
        const kinds = withVersions(this);
        const most = versionBytes(this, kinds) - over;
        trimVersions(this, kinds, Math.max(0, most));
      }
      const { entries, bytes } = this.#totals();
      if (
        entries > MOST.entries ||
        bytes > MOST.bytes ||
        this.#count('lists') > MOST.keptLists
      )
        throw new StoreFull('This place is full');
      last?.();
      return result;
    })();
  }

  insert<K extends Kind>(
    kind: K,
    id: string,
    fields: Fields[K],
    at: number,
    more: { created?: number; trash?: boolean } = {}
  ): void {
    const columns = kept(kind);
    const values: Record<string, unknown> = {
      ...fields,
      id,
      created_at: more.created ?? at,
      changed_at: at,
      deleted_at: more.trash ? at : null,
      deleted_on: more.trash ? this.daysUsed() : null,
      deletion: more.trash ? randomUUID() : null,
    };
    if (kind === 'list' || kind === 'task') {
      columns.push('position');
      const [where, value] =
        kind === 'task'
          ? ['WHERE list = ?', [(fields as TaskFields).list]]
          : ['', []];
      values.position = this.again(
        `SELECT coalesce(max(position), -1) + 1 FROM ${TABLE[kind]} ${where}`
      )
        .pluck()
        .get(...value);
    }
    columns.push('id', 'created_at', 'changed_at');
    columns.push('deleted_at', 'deleted_on', 'deletion');
    this.again(
      `INSERT INTO ${TABLE[kind]} (${columns.map((name) => `"${name}"`).join(', ')})
       VALUES (${columns.map((name) => `@${name}`).join(', ')})`
    ).run(values);
  }

  /** This entry alone. It never lands in a list that is in the trash. */
  fromTrash(kind: Kind, id: string, at: number): void {
    const back = () => {
      if (kind === 'list')
        return { name: this.freeName(this.#row('list', id).name) };
      if (kind === 'task')
        return { list: this.listFor(this.#row('task', id).list, at) };
      return {};
    };
    const set = Object.entries(back());
    this.db
      .prepare(
        `UPDATE ${TABLE[kind]} SET deleted_at = NULL, deleted_on = NULL, deletion = NULL,
         changed_at = ?${set.map(([name]) => `, ${name} = ?`).join('')} WHERE id = ?`
      )
      .run(at, ...set.map(([, value]) => value), id);
  }

  /** The name, with a number added if a list has it already. */
  freeName(name: string): string {
    const taken = new Set(this.lists().map((list) => sameName(list.name)));
    let free = name;
    for (let n = 2; taken.has(sameName(free)); n++)
      free = `${name.slice(0, 240)} ${n}`;
    return free;
  }

  /** The list if it is in use, else the first one, else a new one. */
  listFor(wanted: string, at: number): string {
    const lists = this.lists();
    const found = lists.find((list) => list.id === wanted) ?? lists[0];
    if (found) return found.id;
    const id = randomUUID();
    const { todo } = this.#options.names;
    this.insert(
      'list',
      id,
      { name: todo, status: 'not_started', colour: 'GRAY' },
      at
    );
    return id;
  }
  /** Checks what a person entered. `id`: the entry that is being changed. */
  #allowed<K extends Kind>(
    kind: K,
    given: Record<string, unknown>,
    id?: string
  ): Fields[K] {
    const fields = CHECK[kind](given) as Fields[K];
    if (kind === 'task') {
      const { list } = fields as TaskFields;
      if (this.read('list', list)?.deleted_at !== null)
        throw new NotAllowed('list', 'not there');
    }
    if (kind === 'list') {
      const lists = this.lists();
      const name = sameName((fields as ListFields).name);
      if (lists.some((one) => one.id !== id && sameName(one.name) === name))
        throw new NotAllowed('name', 'taken');
      if (!id && lists.length >= MOST.lists)
        throw new StoreFull('Too many lists');
    }
    return fields;
  }

  #row<K extends Kind>(kind: K, id: string) {
    const row = this.read(kind, id);
    if (!row) throw new NotAllowed('id', 'not there');
    return row as Entry[K] & { deletion: string | null };
  }
  #active<K extends Kind>(kind: K, id: string) {
    const row = this.#row(kind, id);
    if (row.deleted_at !== null) throw new NotAllowed('id', 'in the trash');
    return row;
  }

  #toTrash(
    table: string,
    by: string,
    id: string,
    deletion: string,
    at: number
  ): number {
    return this.db
      .prepare(
        `UPDATE ${table} SET deleted_at = ?, deleted_on = ?, deletion = ?
         WHERE "${by}" = ? AND deleted_at IS NULL AND state = 'here'`
      )
      .run(at, this.daysUsed(), deletion, id).changes;
  }

  /** For good. A list stays while any of its tasks is still kept. */
  #forget(which: string, ...values: number[]): void {
    // The last ones first: they may point to those before them.
    for (const table of entryTables(this.db).reverse()) {
      const keeps = keepsIn(table);
      const ids = this.db
        .prepare(
          `DELETE FROM ${table} WHERE ${which} AND state = 'here'
           ${keeps ? `AND NOT (${keeps})` : ''} RETURNING id`
        )
        .pluck()
        .all(...values) as string[];
      noteErased(this, table, ids);
    }
    this.db
      .prepare(
        `DELETE FROM lists WHERE ${which} AND state = 'here'
         AND NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.list = lists.id)
         ${APPS.filter(
           ({ keepsLists, kinds }) =>
             keepsLists && this.hasTable(kinds[0]?.table ?? '')
         )
           .map(({ keepsLists }) => `AND NOT (${keepsLists})`)
           .join(' ')}`
      )
      .run(...values);
  }

  #count(table: 'days' | 'lists' | 'list_ids'): number {
    return this.again(`SELECT count(*) FROM ${table}`).pluck().get() as number;
  }
  /** How many days the app has been used here. The trash counts in them. */
  daysUsed(): number {
    return this.#count('days');
  }

  /** The import calls this at its end; nothing else adds such IDs. */
  checkListIds(): void {
    if (this.#count('list_ids') > MOST.listIds)
      throw new StoreFull('Too many IDs of lists');
  }

  /** Each date counts once, however the clock jumps. */
  #countDay(now = this.#options.now()): void {
    this.db
      .prepare('INSERT INTO days VALUES (?) ON CONFLICT DO NOTHING')
      .run(localDate(now));
  }

  /** True if today's copy exists. Only the date of the last one counts. */
  #dailyCopy(today: string): boolean {
    if (meta(this.db, 'copied_on') === today) return true;
    const count = Number(meta(this.db, 'daily_copies')) || 0;
    try {
      const kind = (count + 1) % WEEK === 0 ? 'weekly' : 'daily';
      if (!this.#options.copy(kind)) return false;
    } catch (error) {
      if (error instanceof StorageRefused) throw error;
      this.#options.copyFailed(error);
      return false;
    }
    this.db.transaction(() => {
      setMeta(this.db, 'copied_on', today);
      setMeta(this.db, 'daily_copies', count + 1);
    })();
    return true;
  }
}
