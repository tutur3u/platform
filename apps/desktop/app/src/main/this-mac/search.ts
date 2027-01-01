import { setImmediate as othersFirst } from 'node:timers/promises';
import { contactLines } from './contact-lines.ts';
import { noteLines } from './note-lines.ts';
import { isAppKind, kindNamed } from './apps/kinds.ts';
import { APPS } from './apps/list.ts';
import { type Kind, type Store, TABLE } from './store.ts';
import { parentOf } from './subtasks.ts';
import { around, rank, readQuery } from './text-match.ts';

/** What the page shows of an entry that was found. */
export type Found = {
  kind: string;
  id: string;
  name: string;
  /** The part of its text that matches, if its name does not. */
  line: string;
  /** The name of the task that this one is part of. */
  partOf?: string;
  /** Of a task. */
  list: string | null;
  completed: number | null;
  /** A moment, or a date without a time. */
  at: number | string | null;
};

export const MOST_FOUND = 50;
const AT_ONCE = 100;
/** About how long the window answers to nothing else. */
const SLICE_MS = 8;

/** Lists first, as they are few and have short names. */
const ROWS: [string, string][] = [
  [
    'list',
    "SELECT id, name, '' AS more, NULL AS completed, changed_at FROM lists",
  ],
  [
    'task',
    'SELECT id, name, description AS more, completed, changed_at FROM tasks',
  ],
  [
    'event',
    "SELECT id, title AS name, location || ' ' || description AS more, NULL AS completed, changed_at FROM events",
  ],
  [
    'note',
    'SELECT id, title AS name, text AS more, NULL AS completed, changed_at FROM notes',
  ],
  [
    'contact',
    // Numbers once more without what separates them, as many people type them.
    `SELECT id, name, company || ' ' || phones || ' ' || emails || ' ' || address || ' ' || note || ' ' ||
        replace(replace(replace(phones, ' ', ''), '-', ''), '.', '') AS more,
      NULL AS completed, changed_at FROM contacts`,
  ],
  ...APPS.flatMap(({ kinds }) =>
    kinds
      .filter(({ closed }) => !closed)
      .map(({ kind, table, name, more }): [string, string] => [
        kind,
        `SELECT id, ${name} AS name, ${more ?? "''"} AS more, NULL AS completed, changed_at FROM ${table}`,
      ])
  ),
];
/** Every kind that can be found. The box shows each under its app. */
export const SEARCHED: readonly string[] = ROWS.map(([kind]) => kind);
type Row = {
  id: string;
  name: string;
  more: string;
  completed: number | null;
  changed_at: number;
};
type Hit = { kind: string; id: string; rank: number; changed: number };

/** The last search of each asker in a store. An older one gives up. */
const latest = new WeakMap<Store, Map<string, object>>();

/**
 * Reads every entry that is not in the trash, a few at a time, because the
 * whole app waits for the store. Null if the same asker has begun another one
 * since, or if nobody may have the answer any more. With `only`, the others
 * don't take the places of what was asked for.
 *
 * `asker` is a fixed word for one field that a person types into. Fields that
 * can search at the same time need different ones, or one gets no answer.
 */
export async function search(
  store: Store,
  typed: string,
  only?: string | readonly string[],
  asker = typeof only === 'string' ? only : 'planner',
  /** False: no entry is read any more. */
  isCurrent = () => true
): Promise<Found[] | null> {
  const mine = {};
  const askers = latest.get(store) ?? new Map<string, object>();
  latest.set(store, askers.set(asker, mine));
  const query = readQuery(typed);
  if (query.words.length === 0) return [];
  const hits: Hit[] = [];
  let until = performance.now() + SLICE_MS;
  /** Makes room for other work when it is time. False if this one is over. */
  const goOn = async () => {
    if (performance.now() < until) return true;
    await othersFirst();
    until = performance.now() + SLICE_MS;
    return askers.get(asker) === mine && isCurrent();
  };
  for (const [kind, select] of ROWS) {
    const isThere = isAppKind(kind)
      ? store.hasTable(kindNamed(kind).table)
      : store.has(kind as Kind);
    if (!isThere || (only && ![only].flat().includes(kind))) continue;
    const sql = `${select} WHERE id > ? AND deleted_at IS NULL AND state = 'here'
       ORDER BY id LIMIT ${AT_ONCE}`;
    for (let last = ''; ;) {
      // Each batch may resume after a yield. Re-enter the guarded store.
      const rows = store.db.prepare(sql).all(last) as Row[];
      for (const { id, name, more, completed, changed_at } of rows) {
        const found = rank(query, name, more);
        // What is done comes after what is open and matches as well.
        if (found !== undefined)
          hits.push({
            kind,
            id,
            rank: found + (completed === null ? 0 : 0.25),
            changed: changed_at,
          });
        last = id;
        if (!(await goOn())) return null;
      }
      if (rows.length < AT_ONCE) break;
    }
  }
  const shown: Found[] = [];
  hits.sort((a, b) => a.rank - b.rank || b.changed - a.changed);
  for (const { kind, id, rank: found } of hits.slice(0, MOST_FOUND)) {
    // Looking for the line in a long text takes a while too.
    if (!(await goOn())) return null;
    const one = describe(store, kind, id, (text) =>
      found < 4 ? '' : (around(text.replace(/\s+/g, ' '), query) ?? '')
    );
    if (one) shown.push(one);
  }
  return shown;
}

/** Whether an entry that was found is still here. One in the trash is not. */
export function isStillHere(store: Store, kind: string, id: string): boolean {
  if (!SEARCHED.includes(kind)) return false;
  const table = isAppKind(kind) ? kindNamed(kind).table : TABLE[kind as Kind];
  return (
    store.hasTable(table) &&
    store.db
      .prepare(
        `SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL AND state = 'here'`
      )
      .get(id) !== undefined
  );
}

/** Null if it was deleted while the search went on. */
function describe(
  store: Store,
  kind: string,
  id: string,
  line: (text: string) => string
): Found | null {
  const none = { line: '', list: null, completed: null, at: null };
  if (isAppKind(kind)) {
    const { table, name, more } = kindNamed(kind);
    const row = store.db
      .prepare(
        `SELECT ${name} AS name, ${more ?? "''"} AS more FROM ${table}
         WHERE id = ? AND deleted_at IS NULL AND state = 'here'`
      )
      .get(id) as { name: string; more: string } | undefined;
    return row
      ? { ...none, kind, id, name: row.name, line: line(row.more) }
      : null;
  }
  if (kind === 'list') {
    const list = store.read('list', id);
    return list && !list.deleted_at
      ? { ...none, kind, id, name: list.name }
      : null;
  }
  if (kind === 'task') {
    const task = store.read('task', id);
    if (!task || task.deleted_at) return null;
    const { name, description, list, completed, end } = task;
    const { parentName } = parentOf(store, id);
    return {
      kind,
      id,
      name,
      line: line(description),
      ...(parentName !== undefined && { partOf: parentName }),
      list,
      completed,
      at: end,
    };
  }
  if (kind === 'note') {
    const note = store.read('note', id);
    return note && !note.deleted_at
      ? { ...none, kind, id, name: noteLines(note).name, line: line(note.text) }
      : null;
  }
  if (kind === 'contact') {
    const contact = store.read('contact', id);
    if (!contact || contact.deleted_at) return null;
    const { company, phones, emails, address, note } = contact;
    const text = [company, phones, emails, address, note];
    return {
      ...none,
      kind,
      id,
      name: contactLines(contact).name,
      line: line(text.filter(Boolean).join(' · ')),
    };
  }
  const event = store.read('event', id);
  if (!event || event.deleted_at) return null;
  const { title, location, description, first, start } = event;
  const text = [location, description].filter(Boolean).join(' · ');
  return {
    ...none,
    kind,
    id,
    name: title,
    line: line(text),
    at: first ?? start,
  };
}
