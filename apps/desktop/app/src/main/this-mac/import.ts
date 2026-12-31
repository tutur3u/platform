import { statSync } from 'node:fs';
import type { App, FromApp } from './apps/app.ts';
import { bringApp } from './apps/bring.ts';
import { isAppKind, kindNamed } from './apps/kinds.ts';
import { APPS } from './apps/list.ts';
import { EXPORT_KIND, EXPORT_VERSION, linesOf, SINCE } from './export.ts';
import {
  type ContactFields,
  contactFields,
  type EventFields,
  eventFields,
  isId,
  type ListFields,
  listFields,
  type NoteFields,
  noteFields,
  sameName,
  type TaskFields,
  taskFields,
} from './fields.ts';
import { BadFile, copyId } from './leaf.ts';
import {
  COLUMNS,
  type Contact,
  type Fields,
  type Kind,
  type List,
  MOST,
  type Store,
  TABLE,
} from './store.ts';
import { bringLinks, type Link } from './subtasks.ts';

export { BadFile, copyId };

/** More than the largest export can need. */
const LARGEST_FILE = 600_000_000;
/**
 * A whiteboard of 10,000,000 characters, each written as two. A list that
 * remembers as many IDs as a place may hold is far shorter.
 */
const LONGEST_LINE = 25_000_000;

export type FromFile<T> = {
  id: string;
  fields: T;
  created: number;
  trash: boolean;
  /** When it went into the trash. */
  deleted?: number;
  moved: boolean;
};
export type Incoming = {
  /** When the file was exported. Null if it does not say. */
  made: number | null;
  lists: (FromFile<ListFields> & { ids: string[]; position: number })[];
  tasks: (FromFile<TaskFields> & { position: number })[];
  events: FromFile<EventFields>[];
  notes: FromFile<NoteFields>[];
  contacts: FromFile<ContactFields>[];
  /** Of the other apps, by kind. */
  others: Map<string, FromApp[]>;
  /** Which of the tasks are below others. */
  links: Link[];
  /** How many have something that no field here can hold. */
  leftOut: number;
  /**
   * What a contact from here would be in such a file, if it can't hold all of
   * it exactly. One that comes back like that is the same, and not another.
   */
  asWritten?: (contact: Contact) => ContactFields | null;
};

/** A file with nothing in it, to be filled. */
export const nothing = (): Incoming => ({
  made: null,
  lists: [],
  tasks: [],
  events: [],
  notes: [],
  contacts: [],
  others: new Map(),
  links: [],
  leftOut: 0,
});

/** How many entries it has. Lists are counted apart. */
export const entriesIn = (file: Incoming): number =>
  file.tasks.length +
  file.events.length +
  file.notes.length +
  file.contacts.length +
  [...file.others.values()].reduce((sum, { length }) => sum + length, 0);

/** For each kind: the ID in the file, and the one that entry has here now. */
export type Ids = Map<string, Map<string, string>>;

export type Choices = { broughtBack: boolean; copies: boolean };
export type Counts = {
  added: number;
  /** How many of those went into the trash, where they were in the file. */
  trash: number;
  here: number;
  copied: number;
  broughtBack: number;
  moved: number;
  /** Known here, but in the trash, where they stay. */
  inTrash: number;
  /** How many tasks went below others again. Not there if none did. */
  linked?: number;
  /** How many did not, or have another parent here. Not there if none. */
  loose?: number;
};

const isTime = (value: unknown): value is number => Number.isSafeInteger(value);

function common(given: Record<string, unknown>) {
  if (!isId(given.id)) throw new Error('no ID');
  if (!isTime(given.created_at)) throw new Error('no date');
  if (given.deleted_at !== null && !isTime(given.deleted_at))
    throw new Error('no date');
  return {
    id: given.id,
    created: given.created_at,
    trash: given.deleted_at !== null,
    ...(given.deleted_at !== null && { deleted: given.deleted_at }),
    moved: given.moved === true,
  };
}

const position = (given: Record<string, unknown>) =>
  isTime(given.position) ? given.position : 0;

function rememberedIds(given: Record<string, unknown>): string[] {
  const ids = given.ids ?? [];
  if (!Array.isArray(ids) || !ids.every(isId)) throw new Error('bad IDs');
  return ids;
}

const formatOf = (kind: string): number =>
  APPS.find(({ kinds }: App) => kinds.some((one) => one.kind === kind))
    ?.format ?? Number.POSITIVE_INFINITY;

/** Reads and checks the whole file. Throws before anything is written. */
export function readExport(path: string): Incoming {
  if (statSync(path).size > LARGEST_FILE) throw new BadFile('too-large');
  const found = nothing();
  const seen = new Set<string>();
  let expected = -1;
  let fileVersion = 0;
  let count = 0;
  let ids = 0;
  try {
    for (const text of linesOf(path, LONGEST_LINE)) {
      const value = JSON.parse(text) as Record<string, unknown> | null;
      if (expected < 0) {
        if (value?.kind !== EXPORT_KIND) throw new BadFile('not-ours');
        const { version, lines } = value;
        if (!isTime(version) || version < 1) throw new BadFile('damaged');
        if (version > EXPORT_VERSION) throw new BadFile('too-new');
        if (!isTime(lines)) throw new BadFile('damaged');
        expected = lines;
        fileVersion = version;
        const made = Date.parse(String(value.made));
        if (isTime(made)) found.made = made;
        continue;
      }
      count++;
      const [kind, given] = Object.entries(value ?? {})[0] ?? [];
      // Moves are a record of this Mac. No file can add to them.
      if (kind === 'move') continue;
      if (typeof given !== 'object' || given === null)
        throw new Error('no entry');
      const row = given as Record<string, unknown>;
      if (kind === 'subtask') {
        if (fileVersion < SINCE.subtask)
          throw new Error('an entry of a later version');
        const { task, parent } = row;
        if (!isId(task) || !isId(parent) || task === parent)
          throw new Error('no parent');
        if (seen.has(`subtask ${task}`)) throw new Error('two parents');
        seen.add(`subtask ${task}`);
        if (found.links.length >= MOST.entries) throw new BadFile('too-large');
        found.links.push({ task, parent, position: position(row) });
        continue;
      }
      const base = common(row);
      // As in the store: a task and an event may have the same one.
      const name = `${kind} ${base.id}`;
      // An older app would not know it, so the number has to say it is there.
      if (
        kind &&
        Object.hasOwn(SINCE, kind) &&
        fileVersion < SINCE[kind as Kind]
      )
        throw new Error('an entry of a later version');
      if (seen.has(name)) throw new Error('an ID comes twice');
      seen.add(name);
      if (kind === 'list') {
        const remembered = rememberedIds(row);
        ids += remembered.length;
        found.lists.push({
          ...base,
          fields: listFields(row),
          ids: remembered,
          position: position(row),
        });
      } else if (kind === 'task')
        found.tasks.push({
          ...base,
          fields: taskFields(row),
          position: position(row),
        });
      else if (kind === 'event')
        found.events.push({ ...base, fields: eventFields(row) });
      else if (kind === 'note')
        found.notes.push({ ...base, fields: noteFields(row) });
      else if (kind === 'contact')
        found.contacts.push({ ...base, fields: contactFields(row) });
      else if (isAppKind(kind)) {
        if (fileVersion < formatOf(kind))
          throw new Error('an entry of a later version');
        const { check, pack } = kindNamed(kind);
        const entry: FromApp = { ...base, fields: check(row) };
        if (row.with !== undefined) entry.with = row.with;
        else if (pack) throw new Error('a part is missing');
        const known = found.others.get(kind);
        if (known) known.push(entry);
        else found.others.set(kind, [entry]);
      }
      // Each app has a number of its own, so the highest one can't tell.
      else throw new BadFile('too-new');
      if (
        found.lists.length > MOST.keptLists ||
        entriesIn(found) > MOST.entries ||
        ids > MOST.listIds
      )
        throw new BadFile('too-large');
    }
  } catch (error) {
    if (error instanceof BadFile) throw error;
    const first = expected < 0 ? 'not-ours' : 'damaged';
    if (typeof (error as NodeJS.ErrnoException).code === 'string') throw error;
    throw new BadFile(first, `Line ${count + 1}: ${(error as Error).message}`);
  }
  if (expected < 0) throw new BadFile('not-ours');
  if (count !== expected) throw new BadFile('incomplete');
  const order = (a: { position: number }, b: { position: number }) =>
    a.position - b.position;
  found.lists.sort(order);
  found.tasks.sort(order);
  found.links.sort(order);
  return found;
}

/** One that moved to the account doesn't come in, and needs no table. */
const comesIn = ({ moved }: { moved: boolean }): boolean => !moved;

/** Lists are brought first, and another way. */
type One = 'task' | 'event' | 'note' | 'contact';

/**
 * What a person entered, as one text. The list of a task is left out: a task
 * that is already here stays in its list. A note stays put away, or not.
 */
function content(kind: One, fields: Record<string, unknown>) {
  const names: readonly string[] = COLUMNS[kind];
  return JSON.stringify(
    names
      .filter((name) => name !== (kind === 'note' ? 'archived' : 'list'))
      .map((name) => fields[name] ?? null)
  );
}

/** Lists come first. Returns the list here for each list of the file. */
function bringLists(store: Store, lists: Incoming['lists'], at: number) {
  const { db } = store;
  const here = new Map<string, string>();
  const remembered = db
    .prepare('SELECT list FROM list_ids WHERE id = ?')
    .pluck();
  const known = db.prepare('SELECT id FROM lists WHERE id = ?').pluck();
  const remember = db.prepare(
    `INSERT INTO list_ids SELECT @id, @list
     WHERE NOT EXISTS (SELECT 1 FROM lists WHERE id = @id)
     ON CONFLICT DO NOTHING`
  );
  const names = new Map(
    store.lists().map((list) => [sameName(list.name), list.id])
  );
  for (const { id, ids, fields, created, trash } of lists) {
    let list = (known.get(id) ?? remembered.get(id)) as string | undefined;
    if (list) {
      const mine = store.read('list', list) as List | null;
      if (mine && mine.deleted_at !== null && !trash) {
        store.fromTrash('list', list, at);
        names.set(sameName(store.read('list', list)?.name ?? ''), list);
      }
    } else if (!trash) list = names.get(sameName(fields.name));
    if (!list) {
      store.insert('list', id, fields, at, { created, trash });
      if (!trash) names.set(sameName(fields.name), id);
      list = id;
    }
    here.set(id, list);
    for (const other of [id, ...ids])
      if (other !== list) remember.run({ id: other, list });
  }
  return here;
}

/**
 * Adds what is missing. It never replaces or removes anything. Call it inside
 * one `store.write`, so that all of it or nothing is saved.
 */
function bring(
  store: Store,
  file: Incoming,
  at: number,
  choices: Choices
): Counts {
  const counts: Counts = {
    added: 0,
    trash: 0,
    here: 0,
    copied: 0,
    broughtBack: 0,
    moved: 0,
    inTrash: 0,
  };
  const lists = bringLists(store, file.lists, at);
  const ids: Ids = new Map([['list', lists]]);
  const trashed = new Map<string, number>();
  if (file.notes.some(comesIn)) store.makeRoom('note');
  if (file.contacts.some(comesIn)) store.makeRoom('contact');
  const byId = (kind: One) =>
    store.has(kind)
      ? store.db.prepare(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`)
      : null;
  const rows = {
    task: byId('task'),
    event: byId('event'),
    note: byId('note'),
    contact: byId('contact'),
  };

  const one = <K extends One>(
    kind: K,
    { id, fields, created, trash, moved, deleted }: FromFile<Fields[K]>
  ) => {
    const find = (wanted: string) =>
      rows[kind]?.get(wanted) as
        | (Record<string, unknown> & {
            state: string;
            deleted_at: number | null;
          })
        | undefined;
    const mine = find(id);
    const here = ids.get(kind) ?? new Map<string, string>();
    ids.set(kind, here.set(id, id));
    if (moved || mine?.state === 'moved') return counts.moved++;
    const into = (): Fields[K] =>
      kind === 'task'
        ? {
            ...fields,
            list: listOf((fields as TaskFields).list, trash),
          }
        : fields;
    if (!mine) {
      store.insert(kind, id, into(), at, { created, trash });
      if (trash) counts.trash++;
      if (kind === 'task' && deleted !== undefined) trashed.set(id, deleted);
      return counts.added++;
    }
    const inTrash = mine.deleted_at !== null;
    // Trash in the file never becomes active, and changes nothing here.
    if (trash) return inTrash ? counts.inTrash++ : counts.here++;
    const text = content(kind, fields);
    const written =
      kind === 'contact' ? file.asWritten?.(mine as unknown as Contact) : null;
    if (
      content(kind, mine) === text ||
      (written && content(kind, written) === text)
    ) {
      if (!inTrash) return counts.here++;
      if (!choices.broughtBack) return counts.inTrash++;
      store.fromTrash(kind, id, at);
      return counts.broughtBack++;
    }
    const copy = copyId(id, text);
    const earlier = find(copy);
    if (earlier) {
      here.set(id, copy);
      return earlier.deleted_at === null ? counts.here++ : counts.inTrash++;
    }
    if (!choices.copies) return inTrash ? counts.inTrash++ : counts.here++;
    store.insert(kind, copy, into(), at, { created });
    here.set(id, copy);
    return counts.copied++;
  };
  const active = new Map<string, string>();
  const listOf = (id: string, trash: boolean): string => {
    const list = lists.get(id) ?? id;
    // In the trash, a task keeps its list, which may be in the trash too.
    if (trash && store.read('list', list)) return list;
    const into = active.get(list) ?? store.listFor(list, at);
    active.set(list, into);
    return into;
  };
  for (const task of file.tasks) one('task', task);
  for (const event of file.events) one('event', event);
  for (const note of file.notes) one('note', note);
  for (const contact of file.contacts) one('contact', contact);
  for (const app of APPS)
    bringApp(store, app, file.others, at, choices, counts, ids);
  const tasks = ids.get('task') ?? new Map();
  const links = bringLinks(store, file.links, tasks, trashed, at);
  if (links.linked > 0) counts.linked = links.linked;
  if (links.loose > 0) counts.loose = links.loose;
  store.checkListIds();
  return counts;
}

class OnlyCounting extends Error {
  readonly counts: Counts;
  constructor(counts: Counts) {
    super();
    this.counts = counts;
  }
}

/** The same work, undone at the end. So the counts can't be wrong. */
export function countImport(
  store: Store,
  file: Incoming,
  choices: Choices
): Counts {
  try {
    store.write((at) => {
      throw new OnlyCounting(bring(store, file, at, choices));
    });
  } catch (error) {
    if (error instanceof OnlyCounting) return error.counts;
    throw error;
  }
  throw new Error('unreachable');
}

/** True if it has the first entry of a kind, which changes the file's format. */
export const bringsNewKind = (store: Store, file: Incoming): boolean =>
  (file.notes.some(comesIn) && !store.has('note')) ||
  (file.contacts.some(comesIn) && !store.has('contact')) ||
  (file.links.length > 0 && !store.hasTable('subtasks')) ||
  [...file.others].some(
    ([kind, entries]) =>
      entries.some(comesIn) && !store.hasTable(kindNamed(kind).table)
  );

/** `copy` runs first. If it fails, nothing is imported. */
export function importFile(
  store: Store,
  file: Incoming,
  choices: Choices,
  copy: () => void
): Counts {
  copy();
  return store.write((at) => bring(store, file, at, choices));
}
