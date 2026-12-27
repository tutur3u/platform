import { randomUUID } from 'node:crypto';
import { NotAllowed } from '../fields.ts';
import type { Kind, Store } from '../store.ts';
import type { AppKind, Given, Row } from './app.ts';
import { isAppKind, kindNamed, noteFiles } from './kinds.ts';

/** Somebody else changed it since the page read it. */
export class Changed extends Error {}

const own = (kind: AppKind): string[] => [
  ...kind.columns,
  ...(kind.made ?? []),
];

const rowOf = (store: Store, kind: AppKind, id: string): Row | null =>
  store.hasTable(kind.table)
    ? ((store
        .again(`SELECT * FROM ${kind.table} WHERE id = ? AND state = 'here'`)
        .get(id) as Row | undefined) ?? null)
    : null;

function rowThere(store: Store, kind: AppKind, id: string): Row {
  const row = rowOf(store, kind, id);
  if (!row) throw new NotAllowed('id', 'not there');
  return row;
}

/** Whether an entry of any kind is there and not in the trash. */
export function isInUse(store: Store, kind: string, id: unknown): boolean {
  if (typeof id !== 'string') return false;
  const row = isAppKind(kind)
    ? rowOf(store, kindNamed(kind), id)
    : store.read(kind as Kind, id);
  return row?.deleted_at === null;
}

export const readEntry = (store: Store, kind: string, id: string) =>
  rowOf(store, kindNamed(kind), id);

/** Inside one `write`. The import adds entries here as well. */
export function insertEntry(
  store: Store,
  kind: AppKind,
  id: string,
  fields: Given,
  at: number,
  more: { created?: number; trash?: boolean } = {}
): void {
  const names = [
    ...own(kind),
    'id',
    'created_at',
    'changed_at',
    'deleted_at',
    'deleted_on',
    'deletion',
  ];
  store
    .again(
      `INSERT INTO ${kind.table} (${names.map((name) => `"${name}"`).join(', ')})
       VALUES (${names.map((name) => `@${name}`).join(', ')})`
    )
    .run({
      ...fields,
      id,
      created_at: more.created ?? at,
      changed_at: at,
      deleted_at: more.trash ? at : null,
      deleted_on: more.trash ? store.daysUsed() : null,
      deletion: more.trash ? randomUUID() : null,
    });
  noteFiles(store, kind, rowThere(store, kind, id));
}

/** Adds one within a step that is under way. */
export function addWithin(
  store: Store,
  name: string,
  given: Given,
  at: number,
  id: string = randomUUID()
): Row {
  const kind = kindNamed(name);
  const fields = kind.check(given);
  store.makeTable(kind.table);
  kind.allowed?.(store, fields, null);
  insertEntry(store, kind, id, fields, at);
  return rowThere(store, kind, id);
}

/** Refused before the copy, so that a mistake makes no copy. */
export function addEntry(
  store: Store,
  name: string,
  given: Given,
  id?: string
): Row {
  const kind = kindNamed(name);
  const fields = kind.check(given);
  for (const [column, target] of Object.entries(kind.points ?? {}))
    if (fields[column] !== null && !isInUse(store, target, fields[column]))
      throw new NotAllowed(column, 'not there');
  return store.writeNew((at) => addWithin(store, name, given, at, id));
}

/** Changes the given fields only, within a step that is under way. */
export function changeWithin(
  store: Store,
  name: string,
  id: string,
  given: Given,
  at: number,
  seen?: number
): Row {
  const kind = kindNamed(name);
  const old = rowThere(store, kind, id);
  if (old.deleted_at !== null) throw new NotAllowed('id', 'in the trash');
  if (seen !== undefined && old.changed_at !== seen) throw new Changed();
  const fields = kind.check({ ...old, ...given });
  kind.allowed?.(store, fields, old);
  kind.changing?.(store, old, fields, at);
  const set = own(kind).map((column) => `"${column}" = @${column}`);
  store.db
    .prepare(
      `UPDATE ${kind.table} SET ${set.join(', ')}, changed_at = @at WHERE id = @id`
    )
    // Two changes within a millisecond are still two.
    .run({ ...fields, id, at: Math.max(at, old.changed_at + 1) });
  const row = rowThere(store, kind, id);
  noteFiles(store, kind, row);
  return row;
}

export const changeEntry = (
  store: Store,
  name: string,
  id: string,
  given: Given,
  seen?: number
): Row => store.write((at) => changeWithin(store, name, id, given, at, seen));

/** Within a step under way. Returns how many went, with what belongs to it. */
export function removeWithin(
  store: Store,
  kind: AppKind,
  id: string,
  deletion: string,
  at: number
): number {
  const row = rowThere(store, kind, id);
  // Already gone, for example in this same step.
  if (row.deleted_at !== null) return 0;
  kind.refuse?.(store, row);
  store.db
    .prepare(
      `UPDATE ${kind.table} SET deleted_at = ?, deleted_on = ?, deletion = ?
       WHERE id = ?`
    )
    .run(at, store.daysUsed(), deletion, id);
  let gone = 1;
  for (const { kind: other, by } of kind.takes ?? []) {
    const next = kindNamed(other);
    if (!store.hasTable(next.table)) continue;
    for (const below of store.db
      .prepare(
        `SELECT id FROM ${next.table} WHERE "${by}" = ? AND deleted_at IS NULL AND state = 'here'`
      )
      .pluck()
      .all(id) as string[])
      gone += removeWithin(store, next, below, deletion, at);
  }
  return gone;
}

/** Into the trash, with all that belongs to it. Returns how many went along. */
export const removeEntry = (store: Store, name: string, id: string): number =>
  store.write((at) => {
    const kind = kindNamed(name);
    if (rowThere(store, kind, id).deleted_at !== null)
      throw new NotAllowed('id', 'in the trash');
    return removeWithin(store, kind, id, randomUUID(), at) - 1;
  });

/** Within a step under way: it, and what was deleted with it. Returns how many. */
export function backWithin(
  store: Store,
  kind: AppKind,
  id: string,
  at: number
): number {
  const row = rowThere(store, kind, id);
  if (row.deleted_at === null) return 0;
  const set = Object.entries(kind.back?.(store, row) ?? {});
  store.db
    .prepare(
      `UPDATE ${kind.table} SET deleted_at = NULL, deleted_on = NULL, deletion = NULL,
       changed_at = ?${set.map(([name]) => `, "${name}" = ?`).join('')} WHERE id = ?`
    )
    .run(at, ...set.map(([, value]) => value), id);
  let came = 1;
  for (const { kind: other, by } of kind.takes ?? []) {
    const next = kindNamed(other);
    if (!store.hasTable(next.table)) continue;
    for (const below of store.db
      .prepare(
        `SELECT id FROM ${next.table} WHERE "${by}" = ? AND deletion = ? AND state = 'here'`
      )
      .pluck()
      .all(id, row.deletion) as string[])
      came += backWithin(store, next, below, at);
  }
  return came;
}

export const bringBackEntry = (store: Store, name: string, id: string): void =>
  store.write((at) => {
    backWithin(store, kindNamed(name), id, at);
  });

/** Without what is large and how the trash works. */
export function answer(name: string, row: Row): Given {
  const large = kindNamed(name).large ?? [];
  const hidden = [...large, 'deleted_on', 'deletion', 'state'];
  return Object.fromEntries(
    Object.entries(row).filter(([column]) => !hidden.includes(column))
  );
}
