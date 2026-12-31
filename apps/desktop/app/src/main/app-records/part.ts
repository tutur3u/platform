import type { Fields, RecordApp } from '../../shared/app-records/changes.ts';

/** Every table of an app begins with these. The store alone writes them. */
export const SHARED_COLUMNS = `
  id TEXT PRIMARY KEY,
  place TEXT NOT NULL REFERENCES places (id),
  created_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  deleted_at INTEGER,
  -- The number of days of use until then. The clock of the Mac can't change it.
  deleted_on INTEGER CHECK ((deleted_at IS NULL) = (deleted_on IS NULL)),
  revision INTEGER NOT NULL`;

/**
 * Reads the tables of one app in one place. A table holds only the rows of that
 * place here, so no question can forget it. Those in the trash are among them,
 * and the columns in `inside` are not there.
 * Placeholders are plain `?`, one for each value: the database refuses `?1` here.
 */
export type RecordReader = {
  get(sql: string, ...values: (string | number | null)[]): Fields | undefined;
  all(sql: string, ...values: (string | number | null)[]): Fields[];
};

export type RecordKind = {
  kind: string;
  /** Begins with the name of the app: `finance_accounts`. */
  table: string;
  /** Without the shared ones. */
  columns: readonly string[];
  /**
   * Columns that no page gets or sends, such as the key of a file. In a change
   * they stay as they are.
   */
  inside?: readonly string[];
  /** Columns with the ID of an entry of that kind. It has to be in this place. */
  points?: Readonly<Record<string, string>>;
  /** `add`: what was added never changes and never goes, like a movement. */
  may: 'add' | 'all';
  /** Main: no page may add one, because the app itself has to make it. */
  adds?: 'main';
  /**
   * Gets every field of the kind, for a new entry, a change and one that comes
   * back from the trash. It gives back what goes into the table, or throws
   * `NotAllowed` with the field. `db` shows the earlier changes of this save.
   */
  check(
    fields: Fields,
    db: RecordReader,
    /** The ID that a new entry gets. */
    id: string,
    /** The row as it is kept now. Null for a new entry. */
    before: Fields | null
  ): Fields;
  /** Throws `NotAllowed` for an entry that others still need. */
  mayRemove?(id: string, db: RecordReader): void;
  /** From the table to the page and to `check`, such as an amount as text. */
  out?(row: Fields): Fields;
  /** For the search and the trash. Null: neither shows this entry. */
  shown(row: Fields): { name: string; text: string } | null;
  /** What to remember of an entry that leaves the trash, such as its file. */
  leaves?(row: Fields): string;
};

/** One question of the page. It only reads. */
export type RecordRead = {
  /** The page has to send exactly these. */
  fields: readonly string[];
  /** The answer before the first entry, when there is no store yet. */
  empty: unknown;
  /** `db` is only for this one answer. Never keep it for later. */
  run(db: RecordReader, given: Record<string, unknown>): unknown;
};

/** What one app adds to the store. Its version is the number of its steps. */
export type RecordPart = {
  app: RecordApp;
  /**
   * SQL. The first step makes the tables, each later one changes them. A step
   * that an installed app has seen stays as it is, for good.
   */
  steps: readonly [string, ...string[]];
  kinds: readonly RecordKind[];
  reads: Readonly<Record<string, RecordRead>>;
};
