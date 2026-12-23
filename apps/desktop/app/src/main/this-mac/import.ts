import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { EXPORT_KIND, EXPORT_VERSION, linesOf } from './export.ts';
import {
  type EventFields,
  eventFields,
  isId,
  type ListFields,
  listFields,
  sameName,
  type TaskFields,
  taskFields,
} from './fields.ts';
import { COLUMNS, type Fields, type List, MOST, type Store } from './store.ts';

/** More than the largest export can need. */
const LARGEST_FILE = 400_000_000;
/**
 * A description of 100,000 characters, each written as an escape, or a list
 * that remembers as many IDs as a place may hold, with 39 characters for each.
 */
const LONGEST_LINE = 1_000_000 + MOST.listIds * 39;

/** Why a file can't be used. Nothing was written. */
export class BadFile extends Error {
  readonly why: 'not-ours' | 'too-new' | 'incomplete' | 'damaged' | 'too-large';
  constructor(why: BadFile['why'], message: string = why) {
    super(message);
    this.why = why;
  }
}

type FromFile<T> = {
  id: string;
  fields: T;
  created: number;
  trash: boolean;
  moved: boolean;
};
export type Incoming = {
  /** When the file was exported. Null if it does not say. */
  made: number | null;
  lists: (FromFile<ListFields> & { ids: string[]; position: number })[];
  tasks: (FromFile<TaskFields> & { position: number })[];
  events: FromFile<EventFields>[];
};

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

/** Reads and checks the whole file. Throws before anything is written. */
export function readExport(path: string): Incoming {
  if (statSync(path).size > LARGEST_FILE) throw new BadFile('too-large');
  const found: Incoming = {
    made: null,
    lists: [],
    tasks: [],
    events: [],
  };
  const seen = new Set<string>();
  let expected = -1;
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
      const base = common(row);
      // As in the store: a task and an event may have the same one.
      const name = `${kind} ${base.id}`;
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
      else throw new Error('an unknown entry');
      if (
        found.lists.length > MOST.keptLists ||
        found.tasks.length + found.events.length > MOST.entries ||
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
  return found;
}

/**
 * What a person entered, as one text. The list of a task is left out: a task
 * that is already here stays in its list.
 */
function content(kind: 'task' | 'event', fields: Record<string, unknown>) {
  return JSON.stringify(
    COLUMNS[kind]
      .filter((name) => name !== 'list')
      .map((name) => fields[name] ?? null)
  );
}

/** Always the same for the same entry, so a second import adds nothing. */
function copyId(id: string, text: string): string {
  const hex = createHash('sha256').update(`${id}\n${text}`).digest('hex');
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 3) | 8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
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
  const rows = {
    task: store.db.prepare('SELECT * FROM tasks WHERE id = ?'),
    event: store.db.prepare('SELECT * FROM events WHERE id = ?'),
  };

  const one = <K extends 'task' | 'event'>(
    kind: K,
    { id, fields, created, trash, moved }: FromFile<Fields[K]>
  ) => {
    const find = (wanted: string) =>
      rows[kind].get(wanted) as
        | (Record<string, unknown> & {
            state: string;
            deleted_at: number | null;
          })
        | undefined;
    const mine = find(id);
    if (moved || mine?.state === 'moved') return counts.moved++;
    const into = (): Fields[K] =>
      kind === 'event'
        ? fields
        : {
            ...fields,
            list: listOf((fields as TaskFields).list, trash),
          };
    if (!mine) {
      store.insert(kind, id, into(), at, { created, trash });
      if (trash) counts.trash++;
      return counts.added++;
    }
    const inTrash = mine.deleted_at !== null;
    // Trash in the file never becomes active, and changes nothing here.
    if (trash) return inTrash ? counts.inTrash++ : counts.here++;
    const text = content(kind, fields);
    if (content(kind, mine) === text) {
      if (!inTrash) return counts.here++;
      if (!choices.broughtBack) return counts.inTrash++;
      store.fromTrash(kind, id, at);
      return counts.broughtBack++;
    }
    const copy = copyId(id, text);
    const earlier = find(copy);
    if (earlier)
      return earlier.deleted_at === null ? counts.here++ : counts.inTrash++;
    if (!choices.copies) return inTrash ? counts.inTrash++ : counts.here++;
    store.insert(kind, copy, into(), at, { created });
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
