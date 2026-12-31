import { chmodSync, closeSync, openSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  duplicate,
  flush,
  isThere,
  makeFolder,
  moveNew,
  remove,
} from './disk.ts';
import { FORMATS } from './formats.ts';
import { COLUMNS } from './apps/columns.ts';
import { APPS } from './apps/list.ts';

export type Db = Database.Database;

/** A higher one belongs to a newer app and is left untouched. */
export const FORMAT = Math.max(...FORMATS);
/** A new store begins with this one, so an older app can read it as well. */
const FIRST_FORMAT = 1;
export const LOGS = ['-wal', '-shm'] as const;

/** The bytes of everything a person wrote in an entry. */
const SIZE = {
  tasks: (row: string) =>
    `octet_length(${row}.name) + octet_length(${row}.description)`,
  events: (row: string) =>
    `octet_length(${row}.title) + octet_length(${row}.description) + octet_length(${row}.location)`,
  notes: (row: string) =>
    `octet_length(${row}.title) + octet_length(${row}.content) + octet_length(${row}.text)`,
  contacts: (row: string) =>
    ['name', 'company', 'phones', 'emails', 'address', 'note']
      .map((column) => `octet_length(${row}.${column})`)
      .join(' + '),
};
type EntryTable = keyof typeof SIZE;

const counting = (
  table: string,
  size: (row: string) => string = SIZE[table as EntryTable]
) => `
  CREATE TRIGGER ${table}_added AFTER INSERT ON ${table} BEGIN
    UPDATE totals SET entries = entries + 1, bytes = bytes + ${size('new')};
  END;
  CREATE TRIGGER ${table}_changed AFTER UPDATE ON ${table} BEGIN
    UPDATE totals SET bytes = bytes - (${size('old')}) + ${size('new')};
  END;
  CREATE TRIGGER ${table}_removed AFTER DELETE ON ${table} BEGIN
    UPDATE totals SET entries = entries - 1, bytes = bytes - (${size('old')});
  END;`;

const TABLES = `
  CREATE TABLE meta (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE lists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    colour TEXT NOT NULL,
    position INTEGER NOT NULL,
    ${COLUMNS}
  ) STRICT;
  CREATE TABLE list_ids (
    id TEXT PRIMARY KEY,
    list TEXT NOT NULL REFERENCES lists (id) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    list TEXT NOT NULL REFERENCES lists (id),
    priority TEXT,
    start INTEGER,
    end INTEGER,
    completed INTEGER,
    position INTEGER NOT NULL,
    ${COLUMNS}
  ) STRICT;
  CREATE INDEX tasks_by_list ON tasks (list, position);
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    colour TEXT NOT NULL,
    location TEXT NOT NULL,
    first TEXT,
    last TEXT,
    start INTEGER,
    end INTEGER,
    zone TEXT NOT NULL,
    ${COLUMNS},
    CHECK ((first IS NULL) = (last IS NULL)),
    CHECK ((start IS NULL) = (end IS NULL)),
    CHECK ((first IS NULL) <> (start IS NULL))
  ) STRICT;
  CREATE INDEX events_by_start ON events (start);
  CREATE INDEX events_by_first ON events (first);
  CREATE TABLE moves (
    change TEXT PRIMARY KEY,
    entry TEXT NOT NULL,
    kind TEXT NOT NULL,
    account TEXT NOT NULL,
    workspace TEXT NOT NULL,
    board TEXT,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    changed_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE days (date TEXT PRIMARY KEY) STRICT;
  CREATE TABLE totals (
    entries INTEGER NOT NULL,
    bytes INTEGER NOT NULL
  ) STRICT;
  INSERT INTO totals VALUES (0, 0);
  ${counting('tasks')}
  ${counting('events')}`;

/** `text` says the same as `content`, for the search and for lists. */
const NOTES = `
  CREATE TABLE notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    archived INTEGER NOT NULL,
    text TEXT NOT NULL,
    ${COLUMNS}
  ) STRICT;
  CREATE INDEX notes_by_change ON notes (changed_at);
  ${counting('notes')}`;

/** A phone number or an address of mail stands on a line of its own. */
const CONTACTS = `
  CREATE TABLE contacts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company TEXT NOT NULL,
    phones TEXT NOT NULL,
    emails TEXT NOT NULL,
    birthday TEXT,
    address TEXT NOT NULL,
    note TEXT NOT NULL,
    ${COLUMNS}
  ) STRICT;
  ${counting('contacts')}`;

/** Which task is below which. A task that is in no line is one of its own. */
const SUBTASKS = `
  CREATE TABLE subtasks (
    task TEXT PRIMARY KEY REFERENCES tasks (id) ON DELETE CASCADE,
    parent TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    CHECK (task <> parent)
  ) STRICT;
  CREATE INDEX subtasks_by_parent ON subtasks (parent, position);`;

/**
 * The tables that came with each format, made together. Never change a
 * released one.
 */
const STEPS: { format: number; tables: string[]; sql: string }[] = [
  { format: 2, tables: ['notes'], sql: NOTES },
  { format: 3, tables: ['contacts'], sql: CONTACTS },
  ...APPS.map(({ format, kinds, sql, tables = [] }) => ({
    format,
    tables: [...kinds.map(({ table }) => table), ...tables],
    sql: [
      sql,
      ...kinds.map(({ table, texts }) =>
        counting(table, (row) =>
          ['0', ...texts.map((name) => `octet_length(${row}.${name})`)].join(
            ' + '
          )
        )
      ),
    ].join('\n'),
  })),
  { format: 10, tables: ['subtasks'], sql: SUBTASKS },
];

/** What must hold while the store is open; read back at every opening. */
const SETTINGS = {
  synchronous: 2,
  // Without these two, a power cut on a Mac can take what was "saved".
  fullfsync: 1,
  checkpoint_fullfsync: 1,
  temp_store: 2,
  foreign_keys: 1,
  trusted_schema: 0,
  locking_mode: 'exclusive',
  journal_mode: 'wal',
} as const;

function unlock(path: string, key: Buffer, create: boolean): Db {
  const db = new Database(path, { fileMustExist: !create, timeout: 0 });
  try {
    // Part of the format, so an update of the module can't change them.
    for (const value of [
      "cipher = 'chacha20'",
      'legacy = 0',
      'legacy_page_size = 4096',
      'plaintext_header_size = 0',
      'hmac_check = 1',
      'page_size = 4096',
    ])
      db.pragma(value);
    db.key(Buffer.concat([Buffer.from('raw:bin:'), key]));
    for (const [name, value] of Object.entries(SETTINGS)) {
      db.pragma(`${name} = ${value}`);
      if (db.pragma(name, { simple: true }) !== value)
        throw new Error(`The setting ${name} did not hold`);
    }
    // The first real read: a wrong key or a damaged file shows here.
    db.prepare('SELECT count(*) FROM sqlite_schema').get();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export const openDatabase = (path: string, key: Buffer): Db =>
  unlock(path, key, false);

/** It is read for each entry of an import, so its command is kept. */
const metaOf = new WeakMap<Db, ReturnType<Db['prepare']>>();

/** The value of one line in `meta`. */
export function meta(db: Db, name: string): string | null {
  let read = metaOf.get(db);
  if (!read) {
    read = db.prepare('SELECT value FROM meta WHERE name = ?');
    metaOf.set(db, read);
  }
  const row = read.get(name) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: Db, name: string, value: string | number): void {
  db.prepare(
    'INSERT INTO meta VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value'
  ).run(name, String(value));
}

/** Closes it so that everything is in the one file and no log is left. */
export function closeWhole(db: Db): void {
  db.pragma('journal_mode = DELETE');
  db.close();
}

/**
 * Makes a complete database under a temporary name first. So a database
 * without `meta` never exists under the real name.
 */
export function createDatabase(
  path: string,
  key: Buffer,
  place: string,
  fill: (db: Db) => void,
  layout: Pick<Layout, 'tables' | 'first'> = PLANNER
): void {
  const partial = `${path}.partial`;
  for (const end of ['', '-journal', ...LOGS]) remove(partial + end);
  closeSync(openSync(partial, 'wx', 0o600));
  chmodSync(partial, 0o600);
  const db = unlock(partial, key, true);
  try {
    db.transaction(() => {
      db.exec(layout.tables);
      setMeta(db, 'place', place);
      setMeta(db, 'format', layout.first);
      // The oldest format an app must know to read this file.
      setMeta(db, 'readable_from', layout.first);
      setMeta(db, 'copies', 0);
      fill(db);
    })();
    closeWhole(db);
  } catch (error) {
    db.close();
    // It may be a large import that filled the disk.
    for (const end of ['', '-journal', ...LOGS]) remove(partial + end);
    throw error;
  }
  flush(partial);
  moveNew(partial, path);
  flush(dirname(path));
}

/** What stands in these is no entry with dates of its own. */
const WITHOUT_KIND = new Set([
  'subtasks',
  ...APPS.flatMap(({ tables = [] }) => tables),
]);

/** The tables of a later format that this file has, by name. */
const laterTables = (db: Db): string[] =>
  (meta(db, 'tables') ?? '').split(' ').filter(Boolean);

/** The tables of what a person writes and dates; lists are not among them. */
export function entryTables(db: Db): string[] {
  const here = new Set(laterTables(db));
  // Always in the same order, whichever came first: some point to others.
  const later = STEPS.flatMap(({ tables }) => tables);
  return [
    'tasks',
    'events',
    ...later.filter((table) => here.has(table) && !WITHOUT_KIND.has(table)),
  ];
}

/** Lists, tasks and events are always there. */
export const hasTable = (db: Db, table: string): boolean =>
  ['lists', 'tasks', 'events', ...laterTables(db)].includes(table);

/**
 * Gives a store this table, and only this one. Only in the same step as the
 * first entry in it: whoever writes none keeps a file that an older app can
 * open.
 */
export function addTable(db: Db, table: string): void {
  if (hasTable(db, table)) return;
  if (!db.inTransaction) throw new Error('Only together with an entry');
  const step = STEPS.find(({ tables }) => tables.includes(table));
  if (!step) throw new Error('No format has this table');
  db.exec(step.sql);
  setMeta(db, 'tables', [...laterTables(db), ...step.tables].join(' '));
  const format = Math.max(Number(meta(db, 'format')), step.format);
  setMeta(db, 'format', format);
  setMeta(db, 'readable_from', format);
}

/** In memory only: to count what an import into a new place would add. */
export function memoryDatabase(): Db {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = 1');
  db.exec(TABLES);
  return db;
}

export type Checked =
  | { state: 'good'; format: number; entries: number; changed: number | null }
  | { state: 'too-new' | 'damaged' };

/**
 * What one kind of file holds. The planner has one layout. An app whose data must
 * not share the file of the planner brings its own, with formats of its own.
 */
export type Layout = {
  tables: string;
  /** The format that a new file begins with. */
  first: number;
  examine(db: Db, place: string): Checked;
  /** How many copies of each kind stay, if not as many as of the planner. */
  kept?: Readonly<Record<'daily' | 'weekly' | 'before', number>>;
};

const damaged = { state: 'damaged' } as const;

/** Only these say that the file itself is bad. All else is "can't tell". */
const isDamage = (error: unknown): boolean =>
  /^SQLITE_(?:NOTADB|CORRUPT)/.test(
    (error as { code?: string } | null)?.code ?? ''
  );

const NAMES = 'meta lists list_ids moves days totals'.split(' ');

/** SQLite calls an empty file a healthy database, so its word isn't enough. */
export function examine(db: Db, place: string): Checked {
  const found = new Set(
    db.prepare('SELECT name FROM sqlite_schema').pluck().all()
  );
  if (!found.has('meta') || meta(db, 'place') !== place) return damaged;
  const format = Number(meta(db, 'format'));
  if (!Number.isSafeInteger(format) || format < 1) return damaged;
  // Whoever doesn't know a table would leave it out of an export.
  const known = new Set(STEPS.flatMap(({ tables }) => tables));
  if (format > FORMAT || laterTables(db).some((name) => !known.has(name)))
    return { state: 'too-new' };
  const names = [...NAMES, 'tasks', 'events', ...laterTables(db)];
  if (!names.every((name) => found.has(name))) return damaged;
  // Nobody would miss what stands in a table that the file doesn't name.
  if ([...known].some((name) => found.has(name) && !names.includes(name)))
    return damaged;
  if (db.pragma('integrity_check', { simple: true }) !== 'ok') return damaged;
  const facts = db
    .prepare(
      `SELECT count(*) AS entries, max(at) AS changed FROM (${entryTables(db)
        .map(
          (table) =>
            `SELECT max(changed_at, coalesce(deleted_at, 0)) AS at FROM ${table}`
        )
        .join(' UNION ALL ')})`
    )
    .get() as { entries: number; changed: number | null };
  return { state: 'good', format, ...facts };
}

export const PLANNER: Layout = { tables: TABLES, first: FIRST_FORMAT, examine };

/**
 * Checks a duplicate, because opening the original would fold its log into it.
 * Throws if that could not be done, for example on a full disk; that says
 * nothing about the file. `keep` gets the duplicate, whole and in one file.
 */
export function checkFile(
  path: string,
  key: Buffer,
  place: string,
  folder: string,
  keep?: (whole: string) => void,
  layout: Pick<Layout, 'examine'> = PLANNER
): Checked {
  remove(folder);
  makeFolder(folder);
  try {
    const copy = join(folder, basename(path));
    duplicate(path, copy);
    for (const end of LOGS)
      if (isThere(path + end)) duplicate(path + end, copy + end);
    let db: Db | null = null;
    try {
      db = unlock(copy, key, false);
      const result = layout.examine(db, place);
      if (result.state === 'good' && keep) {
        closeWhole(db);
        db = null;
        flush(copy);
        keep(copy);
      }
      return result;
    } catch (error) {
      if (isDamage(error)) return damaged;
      throw error;
    } finally {
      db?.close();
    }
  } finally {
    remove(folder);
  }
}
