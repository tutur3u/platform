import { chmodSync, rmSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { type Choices, MODEL_ROWS, modelChoices } from './choices.ts';
import { at, insideOf } from './files.ts';

type Db = Database.Database;
type Row = Record<string, unknown>;

/**
 * The data format of public Lumen since 0.6.1. `packaging/lumen-takeover.json`
 * tells Lumen the same two numbers.
 */
export const OLDEST_FORMAT = 23;
/** The engine in this app opens nothing newer. Both change together. */
export const NEWEST_FORMAT = 23;

export type Counts = { records: number; chats: number };
export type PathChange = { id: string; path: string };
export type Settled = Counts & {
  /** Checksums of the original files that the records come from. */
  originals: string[];
  /** Every project in Lumen's list but the first. */
  projects: string[];
  /** Projects that had a database once, as Lumen noted in the first one. */
  begun: string[];
  /** Projects in Lumen's bin. */
  bin: string[];
  paths: PathChange[];
};

/** Autopilot. Lumen takes a missing row for "on". */
const RUNNING = 'setting.mind.running';
/**
 * What every copied database says, in Lumen's own words. Autopilot is paused. A
 * model for the search on another computer gets no record until the person
 * starts its index again. No model on another computer or on the internet reads
 * in the background before a new yes. Without this row Lumen would let the one
 * that read here before go on, so it is always there.
 */
const WAITS: ReadonlyMap<string, string> = new Map([
  [RUNNING, 'false'],
  ['setting.ai.index.ended', 'true'],
  ['setting.mind.told', '[""]'],
]);
/**
 * Agreements that end with the copy: to send the records of a project to a
 * model on the internet, for the search in use and for the one being built, to
 * let a model read in the background of every project or word questions there,
 * to search the web in a chat, and to give a talk with Google the records.
 * Lumen ends the first two with the key, so that a key entered later for
 * something else sends nothing by itself. It takes a missing row for a no.
 */
const AGREED = [
  'setting.embeddings.cloud',
  'setting.embeddings.next',
  'setting.ai.agreed',
  'setting.mind.told.questions',
  'setting.web.enabled',
  'setting.voice.records',
  'setting.voice.records.agreed',
  'setting.voice.natural.agreed',
];
/** The projects in Lumen's bin, and since when each one waits there. */
const BIN = 'setting.projects.deleted';
/**
 * Lumen erases a project for good 30 days after it was deleted, right at a
 * start. In a copy these days begin with the copy, so that opening it erases
 * nothing. A list that Lumen could not read either stays as it is.
 */
function waitingFrom(list: string, since: number): string {
  try {
    const projects: unknown = JSON.parse(list);
    if (!Array.isArray(projects)) return list;
    const from = projects.map((one) =>
      one && typeof one === 'object' && !Array.isArray(one)
        ? { ...one, deletedAt: since }
        : one
    );
    return JSON.stringify(from);
  } catch {
    return list;
  }
}
/** Lumen, too, takes a list that can't be read for an empty one. */
function listIn(text: unknown): unknown[] {
  try {
    const list: unknown = JSON.parse(typeof text === 'string' ? text : '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
const isText = (id: unknown): id is string => typeof id === 'string';

class FormatError extends Error {
  readonly code: 'too-old' | 'too-new' | 'SQLITE_CORRUPT';
  constructor(code: FormatError['code']) {
    super(code);
    this.code = code;
  }
}

/** Fixed words of this file, for a list in SQL. */
const listed = (words: string[]) => words.map((word) => `'${word}'`).join(', ');
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const hasTable = (db: Db, name: string) =>
  db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) !== undefined;
const count = (db: Db, table: string, where = '') =>
  hasTable(db, table)
    ? (db
        .prepare(`SELECT count(*) FROM ${quoted(table)} ${where}`)
        .pluck()
        .get() as number)
    : 0;

/** What the copy of this database says about models. */
const choicesFor = (db: Db): Choices =>
  modelChoices(
    new Map(
      db
        .prepare(`SELECT key, value FROM meta WHERE ${MODEL_ROWS}`)
        .raw()
        .all() as [string, string][]
    )
  );

/**
 * Paths into the old folder lead to the same file in the new one. Folders and
 * zips of the person elsewhere stay where they are.
 */
function changePaths(db: Db, from: string, place: string): PathChange[] {
  if (!hasTable(db, 'mind_sources')) return [];
  const rows = db
    .prepare('SELECT id, path FROM mind_sources ORDER BY rowid')
    .all() as PathChange[];
  const change = db.prepare('UPDATE mind_sources SET path = ? WHERE id = ?');
  return rows.flatMap(({ id, path }) => {
    const way = isAbsolute(path) ? insideOf(from, path) : undefined;
    if (way === undefined) return [];
    change.run(place + way, id);
    return [{ id, path: place + way }];
  });
}

/**
 * Opens a copied database, which is the first time that anything opens it. It
 * takes in what lies beside it, checks it, writes what waits, ends the
 * agreements above, takes back models as `choices.ts` says, lets the days in the
 * bin begin at `since` and leaves one file.
 */
export function settleDatabase(
  path: string,
  { from, place, since }: { from: string; place: string; since: number }
): Settled {
  const db = new Database(path, { fileMustExist: true });
  let settled: Settled;
  try {
    const format = db.pragma('user_version', { simple: true }) as number;
    if (format > NEWEST_FORMAT) throw new FormatError('too-new');
    if (format < OLDEST_FORMAT) throw new FormatError('too-old');
    if (db.pragma('integrity_check', { simple: true }) !== 'ok')
      throw new FormatError('SQLITE_CORRUPT');
    db.pragma('synchronous = FULL');
    settled = db.transaction(() => {
      // An UPDATE where it can be, so that the row keeps its place.
      const write = db.prepare(
        `INSERT INTO meta (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`
      );
      for (const row of WAITS) write.run(...row);
      db.exec(`DELETE FROM meta WHERE key IN (${listed(AGREED)})`);
      const end = db.prepare('DELETE FROM meta WHERE key = ?');
      for (const [key, value] of choicesFor(db))
        if (value === null) end.run(key);
        else write.run(key, value);
      const read = db.prepare('SELECT value FROM meta WHERE key = ?').pluck();
      const waiting = read.get(BIN);
      if (typeof waiting === 'string')
        write.run(BIN, waitingFrom(waiting, since));
      return {
        records: count(db, 'records', 'WHERE deleted = 0'),
        chats: count(db, 'chat_threads'),
        originals: hasTable(db, 'raw_blobs')
          ? (db.prepare('SELECT hash FROM raw_blobs').pluck().all() as string[])
          : [],
        projects: hasTable(db, 'local_projects')
          ? (db
              .prepare(
                'SELECT id FROM local_projects ORDER BY rowid LIMIT -1 OFFSET 1'
              )
              .pluck()
              .all() as string[])
          : [],
        begun: listIn(read.get('setting.projects.begun')).filter(isText),
        bin: listIn(waiting)
          .map((one) => (one as { id?: unknown } | null)?.id)
          .filter(isText),
        paths: changePaths(db, from, place),
      };
    })();
    db.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  if (at(`${path}-wal`)?.size || at(`${path}-journal`))
    throw new Error('The copy was not taken in as a whole');
  for (const end of ['-wal', '-shm']) rmSync(path + end, { force: true });
  chmodSync(path, 0o600);
  return settled;
}

function same(a: unknown, b: unknown): boolean {
  if (Buffer.isBuffer(a) && Buffer.isBuffer(b)) return a.equals(b);
  // Whole numbers come as bigint, so 1 and 1.0 are not the same.
  return Object.is(a, b);
}

function sameRow(a: Row, b: Row): boolean {
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => same(a[name], b[name]))
  );
}

type Part = { type: string; name: string; sql: string | null };
const partsOf = (db: Db) =>
  db
    .prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name')
    .all() as Part[];

/**
 * Whether the copy holds every row of the original, and no other. What waits,
 * the agreements above, the models, the days in the bin and the paths in
 * `changes` are the only differences allowed. What waits has to be there, each
 * model has to be as `choices.ts` says, and the days have to begin at `since`.
 * `original` is a copy for this comparison alone, because opening a database can
 * change it.
 */
export function compareDatabases(
  original: string,
  copy: string,
  changes: readonly PathChange[],
  since: number
): boolean {
  const old = new Database(original, { fileMustExist: true });
  const now = new Database(copy, { fileMustExist: true });
  try {
    // Opened for reading only, it would leave two files beside itself.
    now.pragma('query_only = ON');
    for (const db of [old, now]) db.defaultSafeIntegers(true);
    const format = (db: Db) => db.pragma('user_version', { simple: true });
    if (format(old) !== format(now)) return false;
    const [before, after] = [partsOf(old), partsOf(now)];
    if (JSON.stringify(before) !== JSON.stringify(after)) return false;
    const said = now.prepare('SELECT value FROM meta WHERE key = ?').pluck();
    for (const [key, value] of WAITS) if (said.get(key) !== value) return false;
    const choices = choicesFor(old);
    for (const [key, value] of choices)
      if ((said.get(key) ?? null) !== value) return false;
    const chosen = [...choices.keys()];
    const paths = new Map(changes.map(({ id, path }) => [id, path]));
    return before
      .filter(
        // The tables behind a virtual one hold its rows, and are looked at.
        ({ type, sql }) =>
          type === 'table' && !/^\s*CREATE\s+VIRTUAL\b/i.test(sql ?? '')
      )
      .every(({ name }) => {
        // Read by the same key in both, so nothing has to be held in memory.
        const key = name === 'meta' ? 'ORDER BY key' : '';
        const rows = (db: Db) =>
          db
            .prepare(`SELECT * FROM ${quoted(name)} ${key}`)
            .iterate() as IterableIterator<Row>;
        const wanted = (row: Row): Row => {
          if (name === 'mind_sources' && paths.has(row.id as string))
            return { ...row, path: paths.get(row.id as string) };
          const isBin = name === 'meta' && row.key === BIN;
          return isBin && typeof row.value === 'string'
            ? { ...row, value: waitingFrom(row.value, since) }
            : row;
        };
        const without = name === 'meta' ? chosen : null;
        return sameRows(rows(old), rows(now), wanted, without);
      });
  } finally {
    now.close();
    old.close();
  }
}

function sameRows(
  old: IterableIterator<Row>,
  now: IterableIterator<Row>,
  wanted: (row: Row) => Row,
  /** Only for `meta`: keys that were looked at already. */
  chosen: string[] | null
): boolean {
  const next = (rows: IterableIterator<Row>, without: string[]) => {
    let row = rows.next();
    while (chosen && !row.done && without.includes(row.value.key as string))
      row = rows.next();
    return row;
  };
  try {
    for (;;) {
      const a = next(old, [...WAITS.keys(), ...AGREED, ...(chosen ?? [])]);
      const b = next(now, [...WAITS.keys(), ...(chosen ?? [])]);
      if (a.done || b.done) return a.done === b.done;
      if (!sameRow(wanted(a.value), b.value)) return false;
    }
  } finally {
    old.return?.();
    now.return?.();
  }
}

/**
 * What only a person puts in. Memories and skills are `studio_entries`. Lumen
 * adds a checkpoint when it clears old notes, which may have named a change.
 */
const OF_A_PERSON = [
  ...['records', 'chat_threads', 'chat_turns', 'studio_chats'],
  ...['studio_entries', 'mind_sources', 'raw_inputs', 'audit_checkpoints'],
];
/** Lumen's own lists are in every new folder, with 0 as their time. */
const OWN_LIST = 'WHERE updated_at > 0';
/**
 * Lumen's page sends these by itself, and they are noted like the changes of a
 * person: looks and layouts, the language at every opening, and an empty chat
 * that comes and goes with a look at Chat. A real chat has a row of its own.
 */
const BY_THE_PAGE = [
  'PATCH /api/preferences',
  'PUT /api/mind/settings',
  'POST /api/chat/open',
  'DELETE /api/chat/:id/draft',
  'POST /api/keys/notice',
];
/**
 * Entering an AI key, choosing it and taking it away puts no data into Lumen.
 * The key itself is in the keychain of macOS, and nothing here reads or removes
 * it.
 */
const FOR_A_KEY = [
  'PUT /api/keys/:name',
  'POST /api/keys/:provider/slots',
  'PUT /api/keys/:provider/slots/:slot',
  'PUT /api/keys/:provider/active',
  'POST /api/keys/:provider/allow',
  'POST /api/keys/:provider/slots/:slot/view',
  'DELETE /api/keys/:name',
  'DELETE /api/keys/:provider/slots/:slot',
  'DELETE /api/keys/:provider/older',
  'DELETE /api/keys/:provider/allow',
];
/** Lumen notes every change that a person makes, also to settings and keys. */
const BY_A_PERSON = `WHERE actor <> 'system' AND action NOT IN (${listed([...BY_THE_PAGE, ...FOR_A_KEY])})`;
/**
 * What a person chooses for Autopilot comes the same way as the language, so
 * only the choice itself tells. Without one, Autopilot is on.
 */
const CHOICES = `WHERE key IN (${listed([
  'setting.mind.autonomy',
  'setting.mind.recall',
  'setting.mind.ai',
  'setting.mind.aiDaily',
  'setting.mind.aiDailyUsd',
])}) OR (key = '${RUNNING}' AND value <> 'true')`;

/** Whether a database holds nothing of a person. The path names a copy of it. */
export function isUnused(path: string): boolean {
  const db = new Database(path, { fileMustExist: true });
  try {
    return (
      OF_A_PERSON.every((table) => count(db, table) === 0) &&
      // The first project is there from the start.
      count(db, 'local_projects') <= 1 &&
      count(db, 'collections', OWN_LIST) === 0 &&
      count(db, 'audit_events', BY_A_PERSON) === 0 &&
      count(db, 'meta', CHOICES) === 0
    );
  } finally {
    db.close();
  }
}
