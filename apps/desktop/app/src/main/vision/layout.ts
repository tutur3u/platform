import {
  type Checked,
  type Db,
  type Layout,
  meta,
} from '../this-mac/database.ts';

/**
 * The file of the vision boards. It is apart from the planner: an older app
 * that doesn't know it still opens the planner, and photos make neither the
 * planner nor its copies larger. Its formats have numbers of their own. What is
 * released stays as it is; a change of a table or of what a board may hold takes
 * a new number.
 */
export const VISION_FORMAT = 1;

const TABLES = `
  CREATE TABLE meta (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE boards (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    changed_at INTEGER NOT NULL,
    deleted_at INTEGER,
    -- How many days the boards had been used at the deletion.
    deleted_on INTEGER,
    CHECK ((deleted_at IS NULL) = (deleted_on IS NULL))
  ) STRICT;
  CREATE TABLE photos (
    id TEXT PRIMARY KEY,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    -- Since when no board has it. It stays for a while, so "Undo" still works.
    unused_at INTEGER
  ) STRICT;
  -- A photo that a board has can't be deleted.
  CREATE TABLE board_photos (
    board TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    photo TEXT NOT NULL REFERENCES photos (id),
    PRIMARY KEY (board, photo)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX board_photos_by_photo ON board_photos (photo);
  CREATE TABLE days (date TEXT PRIMARY KEY) STRICT;`;
const NAMES = ['meta', 'boards', 'photos', 'board_photos', 'days'];

/** The same questions as for the planner, about these tables. */
function examine(db: Db, place: string): Checked {
  const damaged = { state: 'damaged' } as const;
  const found = new Set(
    db.prepare('SELECT name FROM sqlite_schema').pluck().all()
  );
  if (!found.has('meta') || meta(db, 'place') !== place) return damaged;
  // Another kind of file in this folder is not ours to change.
  if (meta(db, 'holds') !== 'vision') return damaged;
  const format = Number(meta(db, 'format'));
  if (!Number.isSafeInteger(format) || format < 1) return damaged;
  if (format > VISION_FORMAT) return { state: 'too-new' };
  if (!NAMES.every((name) => found.has(name))) return damaged;
  if (db.pragma('integrity_check', { simple: true }) !== 'ok') return damaged;
  if ((db.pragma('foreign_key_check') as unknown[]).length > 0) return damaged;
  const facts = db
    .prepare(
      `SELECT count(*) AS entries,
         max(max(changed_at, coalesce(deleted_at, 0))) AS changed FROM boards`
    )
    .get() as { entries: number; changed: number | null };
  return { state: 'good', format, ...facts };
}

export const VISION: Layout = {
  tables: TABLES,
  first: VISION_FORMAT,
  examine,
  // With photos in it, each copy can be large.
  kept: { daily: 3, weekly: 1, before: 1 },
};
