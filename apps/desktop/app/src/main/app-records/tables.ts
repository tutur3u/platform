import {
  type Checked,
  type Db,
  type Layout,
  meta,
} from '../this-mac/database.ts';

/** Of the store itself. An app that adds a table does not change it. */
const FORMAT = 1;
/** Marks the file, so that no other kind of file is ever taken for it. */
export const HOLDS = 'records';

const TABLES = `
  CREATE TABLE meta (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  -- This Mac, or one workspace of one account. No entry is without one.
  CREATE TABLE places (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('mac', 'workspace')),
    account TEXT NOT NULL,
    workspace TEXT NOT NULL,
    UNIQUE (kind, account, workspace),
    CHECK ((kind = 'mac') = (account = '' AND workspace = '')),
    CHECK ((account = '') = (workspace = ''))
  ) STRICT;
  -- Each save once: what the page asked, and what later goes to the cloud.
  CREATE TABLE saves (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    operation TEXT NOT NULL UNIQUE,
    place TEXT NOT NULL REFERENCES places (id),
    app TEXT NOT NULL,
    request TEXT NOT NULL,
    content TEXT NOT NULL,
    entries TEXT NOT NULL,
    at INTEGER NOT NULL,
    day INTEGER NOT NULL, -- of use, counted like those of the trash
    UNIQUE (place, app, request)
  ) STRICT;
  -- What left the trash for good, without what stood in it.
  CREATE TABLE gone (
    id TEXT PRIMARY KEY,
    place TEXT NOT NULL REFERENCES places (id),
    app TEXT NOT NULL,
    kind TEXT NOT NULL,
    note TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT;
  -- The days on which the store was used. The trash counts in them.
  CREATE TABLE days (date TEXT PRIMARY KEY) STRICT;`;

const NAMES = ['meta', 'places', 'saves', 'gone', 'days'];
const damaged = { state: 'damaged' } as const;

/** Only a name that can stand in a command as it is. */
export const isName = (name: string): boolean => /^[a-z][a-z_]*$/.test(name);

/** The tables of all apps, also of one that only a newer Tuturuuu knows. */
export const appTables = (db: Db): string[] =>
  (meta(db, 'tables') ?? '').split(' ').filter(Boolean);

/** The version of an app's part in this file. 0: it has none yet. */
export const versionOf = (db: Db, app: string): number =>
  Number(meta(db, `part.${app}`) ?? 0);

/**
 * A file with a part that is too new is still good: only that app stays closed.
 * So the version of a part plays no role here.
 */
function examine(db: Db, place: string): Checked {
  const found = new Set(
    db.prepare('SELECT name FROM sqlite_schema').pluck().all()
  );
  if (!found.has('meta') || meta(db, 'place') !== place) return damaged;
  // Another kind of file in this folder is not ours to change.
  if (meta(db, 'holds') !== HOLDS) return damaged;
  const format = Number(meta(db, 'format'));
  if (!Number.isSafeInteger(format) || format < 1) return damaged;
  if (format > FORMAT) return { state: 'too-new' };
  const tables = appTables(db);
  if (![...NAMES, ...tables].every((name) => found.has(name) && isName(name)))
    return damaged;
  if (db.pragma('integrity_check', { simple: true }) !== 'ok') return damaged;
  // `main`, because an open store shows only one place under the bare names.
  const dates = tables.map(
    (table) =>
      `SELECT max(changed_at, coalesce(deleted_at, 0)) AS at FROM main.${table}`
  );
  const facts = db
    .prepare(
      `SELECT count(*) AS entries, max(at) AS changed
       FROM (${dates.join(' UNION ALL ') || 'SELECT 1 AS at WHERE 0'})`
    )
    .get() as { entries: number; changed: number | null };
  return { state: 'good', format, ...facts };
}

/** What stands in "This Mac Records", for the code that keeps the planner. */
export const RECORDS: Layout = { tables: TABLES, first: FORMAT, examine };
