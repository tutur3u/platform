import { randomUUID } from 'node:crypto';
import { COLUMNS } from './columns.ts';
import { cleanText, isId, NotAllowed } from '../fields.ts';
import type { Store } from '../store.ts';
import type { App, AppKind, Given, Row } from './app.ts';
import { trimVersions } from './version-room.ts';

/** Checks a content, and takes its words from it. Throws if it is wrong. */
export type ReadContent = (
  given: unknown,
  longest: number,
  clean: (text: string) => string
) => {
  content: string;
  text: string;
  /** IDs of the shared files that it shows. */
  files?: string[];
};

/** One kind of what is a title and one content. */
type Shared = {
  kind: string;
  table: string;
  /** The call that lists them. */
  list: string;
  read: ReadContent;
  longest: number;
  /** The kind its parent has, if that is another one. Then it needs one. */
  within?: string;
  /** Has no parent. */
  isFlat?: boolean;
};

const LONGEST_TITLE = 4_000;
const DEEPEST = 20;
const MOST_ROWS = 2_000;
const LINE = 200;
const MOST_VERSIONS = 50;
const VERSION_BYTES = 20_000_000;
/** Of all entries of one kind together. The oldest go first. */
const KIND_VERSION_BYTES = 40_000_000;
/** Ten minutes. */
const BETWEEN_VERSIONS = 600_000;

const tables = ({ table }: Shared) => `
  CREATE TABLE ${table} (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    parent TEXT,
    position INTEGER NOT NULL,
    archived INTEGER NOT NULL,
    text TEXT NOT NULL,
    -- IDs of shared files, with a space between them.
    files TEXT NOT NULL,
    ${COLUMNS}
  ) STRICT;
  CREATE INDEX ${table}_by_parent ON ${table} (parent, position);
  CREATE INDEX ${table}_by_change ON ${table} (changed_at);
  CREATE TABLE ${table}_versions (
    entry TEXT NOT NULL REFERENCES ${table} (id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    files TEXT NOT NULL,
    -- When it became an earlier version, and when it was written.
    saved_at INTEGER NOT NULL,
    written_at INTEGER NOT NULL,
    PRIMARY KEY (entry, version)
  ) STRICT;
  CREATE TRIGGER ${table}_versions_added AFTER INSERT ON ${table}_versions BEGIN
    UPDATE totals SET bytes = bytes + octet_length(new.title) + octet_length(new.content);
  END;
  CREATE TRIGGER ${table}_versions_removed AFTER DELETE ON ${table}_versions BEGIN
    UPDATE totals SET bytes = bytes - octet_length(old.title) - octet_length(old.content);
  END;`;

type Page = {
  title: string;
  content: string;
  parent: string | null;
  position: number;
  archived: number;
  text: string;
  files: string;
};

function checked(shared: Shared, given: Given): Page {
  const { title, content, parent, position, archived } = given;
  if (typeof title !== 'string') throw new NotAllowed('title', 'no text');
  const name = cleanText(title);
  if (name.length > LONGEST_TITLE) throw new NotAllowed('title', 'too long');
  if (parent !== null && !isId(parent)) throw new NotAllowed('parent', 'no ID');
  if (shared.within ? parent === null : shared.isFlat && parent !== null)
    throw new NotAllowed('parent', 'not as it has to be');
  if (!Number.isSafeInteger(position) || Math.abs(Number(position)) > 1e9)
    throw new NotAllowed('position', 'no place');
  if (![0, 1, true, false].includes(archived as number))
    throw new NotAllowed('archived', 'not yes or no');
  try {
    const read = shared.read(content, shared.longest, cleanText);
    const files = [...new Set(read.files ?? [])];
    if (!files.every(isId)) throw new Error('not the ID of a file');
    return {
      title: name,
      content: read.content,
      text: read.text,
      files: files.join(' '),
      parent: parent as string | null,
      position: Number(position),
      archived: Number(archived),
    };
  } catch (error) {
    throw new NotAllowed('content', (error as Error).message);
  }
}

/** The parents of an entry, the nearest first. Ends at a circle. */
function above(store: Store, table: string, id: string | null): string[] {
  const parent = store
    .again(`SELECT parent FROM ${table} WHERE id = ?`)
    .pluck();
  const found: string[] = [];
  for (let next = id; next && found.length <= DEEPEST;) {
    if (found.includes(next)) break;
    found.push(next);
    next = (parent.get(next) as string | null | undefined) ?? null;
  }
  return found;
}

/** How many levels lie below an entry. */
const levelsBelow = (store: Store, table: string, id: string): number =>
  store.db
    .prepare(
      `WITH RECURSIVE below (id, level) AS (
         SELECT ?, 0
         UNION SELECT ${table}.id, level + 1 FROM ${table}
           JOIN below ON ${table}.parent = below.id
           WHERE level <= ${DEEPEST} AND deleted_at IS NULL AND state = 'here'
       ) SELECT max(level) FROM below`
    )
    .pluck()
    .get(id) as number;

const isActive = (store: Store, table: string, id: string): boolean =>
  store
    .again(
      `SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL AND state = 'here'`
    )
    .get(id) !== undefined;

/** Keeps the state before a change, unless a recent one is kept already. */
export function keepVersion(
  store: Store,
  kind: AppKind,
  old: Row,
  at: number,
  always = false
): void {
  const { db } = store;
  const { table } = kind;
  const last = db
    .prepare(
      `SELECT version, saved_at FROM ${table}_versions WHERE entry = ?
       ORDER BY version DESC LIMIT 1`
    )
    .get(old.id) as { version: number; saved_at: number } | undefined;
  // A clock that was set back must not stop this for long.
  const since = last ? Math.abs(at - last.saved_at) : Number.POSITIVE_INFINITY;
  if (!always && since < BETWEEN_VERSIONS) return;
  db.prepare(`INSERT INTO ${table}_versions VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    old.id,
    (last?.version ?? 0) + 1,
    old.title,
    old.content,
    old.files,
    at,
    old.changed_at
  );
  db.prepare(
    `DELETE FROM ${table}_versions WHERE entry = @id AND version IN (
       SELECT version FROM (
         SELECT version, row_number() OVER newest AS place,
           sum(octet_length(title) + octet_length(content)) OVER newest AS bytes
         FROM ${table}_versions WHERE entry = @id
         WINDOW newest AS (ORDER BY version DESC)
       ) WHERE place > ${MOST_VERSIONS} OR (bytes > ${VERSION_BYTES} AND place > 1))`
  ).run({ id: old.id });
  trimVersions(store, [kind], KIND_VERSION_BYTES);
}

function kindOf(shared: Shared, inside: readonly Shared[]): AppKind {
  const { kind, table, within } = shared;
  const parents = within
    ? (inside.find((one) => one.kind === within)?.table ?? table)
    : table;
  const takes = inside
    .filter((one) => !one.isFlat && (one.within ?? one.kind) === kind)
    .map((one) => ({ kind: one.kind, by: 'parent' }));
  const inner = inside.filter((one) => one.within === kind);
  const self: AppKind = {
    kind,
    table,
    columns: ['title', 'content', 'parent', 'position', 'archived'],
    where: ['parent', 'position', 'archived'],
    points: shared.isFlat ? {} : { parent: within ?? kind },
    made: ['text', 'files'],
    texts: ['title', 'content', 'text'],
    versions: true,
    large: ['content', 'text', 'files'],
    files: (store, row) => {
      const all = store
        .again(`SELECT files FROM ${table}_versions WHERE entry = ?`)
        .pluck()
        .all(row.id) as string[];
      const ids = [String(row.files), ...all].join(' ').split(' ');
      return [...new Set(ids.filter(Boolean))];
    },
    name: 'title',
    more: 'text',
    takes,
    // What lies in it can't be anywhere else.
    ...(inner.length > 0 && {
      keeps: inner
        .map(
          (one) =>
            `EXISTS (SELECT 1 FROM ${one.table} WHERE parent = ${table}.id)`
        )
        .join(' OR '),
    }),
    check: (given) => checked(shared, given),
    allowed(store, fields, old) {
      const parent = fields.parent as string | null;
      if (parent === null || parent === old?.parent) return;
      if (!isActive(store, parents, parent))
        throw new NotAllowed('parent', 'not there');
      if (within) return;
      const over = above(store, table, parent);
      if (old && over.includes(old.id))
        throw new NotAllowed('parent', 'inside itself');
      const below = old ? levelsBelow(store, table, old.id) : 0;
      if (over.length + below >= DEEPEST)
        throw new NotAllowed('parent', 'too deep');
    },
    changing(store, old, fields, at) {
      if (fields.content !== old.content || fields.title !== old.title)
        keepVersion(store, self, old, at);
    },
    back(store, row) {
      const parent = row.parent as string | null;
      if (parent === null || isActive(store, parents, parent)) return {};
      if (within) throw new NotAllowed('parent', 'in the trash');
      // Its place is gone, so it comes back at the top.
      return { parent: null };
    },
    settle(store, added, at) {
      const row = store.db.prepare(
        `SELECT parent, deleted_at FROM ${table} WHERE id = ?`
      );
      const up = store.db.prepare(
        `UPDATE ${table} SET parent = NULL WHERE id = ?`
      );
      const holder = store.db.prepare(
        `SELECT deleted_at, deletion FROM ${parents} WHERE id = ?`
      );
      const along = store.db.prepare(
        `UPDATE ${table} SET deleted_at = ?, deleted_on = ?, deletion = ? WHERE id = ?`
      );
      let gone = 0;
      for (const id of added) {
        const { parent, deleted_at } = row.get(id) as {
          parent: string | null;
          deleted_at: number | null;
        };
        if (parent === null) continue;
        const fits =
          deleted_at === null
            ? isActive(store, parents, parent)
            : holder.get(parent) !== undefined;
        if (within) {
          if (fits || deleted_at !== null) continue;
          // It goes where the one is that it lies in, and comes back with it.
          // Its own days in the trash begin today.
          const held = holder.get(parent) as Row | undefined;
          const [when, deletion] =
            // Not there, or moved away without having been deleted.
            held == null || held.deleted_at === null
              ? [at, randomUUID()]
              : [held.deleted_at, held.deletion];
          along.run(when, store.daysUsed(), deletion, id);
          gone++;
          continue;
        }
        const over = above(store, table, parent);
        if (!fits || over.includes(id) || over.length >= DEEPEST) up.run(id);
      }
      return gone;
    },
  };
  return self;
}

/** For each app that keeps titles with one content. */
export function sharedApp(format: number, all: readonly Shared[]): App {
  const calls: App['calls'] = {};
  for (const { list, table } of all)
    calls[list] = {
      fields: [],
      empty: [],
      read: (store) =>
        (
          store.db
            .prepare(
              `SELECT id, title, substr(text, 1, ${LINE}) AS line, parent, position, archived, changed_at
               FROM ${table} WHERE deleted_at IS NULL AND state = 'here'
               ORDER BY changed_at DESC, id LIMIT ${MOST_ROWS}`
            )
            .all() as { line: string }[]
        ).map((row) => ({
          ...row,
          line: row.line.trim().split('\n', 1)[0] ?? '',
        })),
    };
  return {
    format,
    sql: all.map(tables).join('\n'),
    tables: all.map(({ table }) => `${table}_versions`),
    kinds: all.map((one) => kindOf(one, all)),
    calls,
  };
}
