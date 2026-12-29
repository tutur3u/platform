import {
  answer,
  addEntry,
  bringBackEntry,
  Changed,
  changeEntry,
  readEntry,
  removeEntry,
} from './apps/entries.ts';
import { isAppKind, kindNamed } from './apps/kinds.ts';
import { APPS } from './apps/list.ts';
import { readVersion, useVersion, versions } from './apps/versions.ts';
import { contactLines } from './contact-lines.ts';
import { isId, NotAllowed } from './fields.ts';
import type { Hit } from './hit.ts';
import { KeychainRefused } from './keys.ts';
import { noteLines, START } from './note-lines.ts';
import { type Found, search } from './search.ts';
import {
  type Contact,
  type Event,
  type Kind,
  type Note as NoteEntry,
  type Store,
  StoreFull,
  TABLE,
} from './store.ts';
import type { ThisMac } from './this-mac.ts';

/** What a screen may show at once. */
const MOST_ROWS = 2_000;
const DAY = 86_400_000;
/** Six weeks and a bit: the largest month view. */
const LONGEST_RANGE = 45 * DAY;
/** A whole note with its title. */
const LONGEST_COPY = 510_000;
const LONGEST_SEARCH = 1_000;
/** Far more than anybody clicks or types, but an end to a script gone wild. */
const RATE = { calls: 300, within: 10_000 };

export type Screen = 'home' | 'tasks' | 'calendar';
const SCREENS: readonly unknown[] = ['home', 'tasks', 'calendar'];

/** The one line on Home. */
export type Note =
  /** Nothing is written yet, and nobody is signed in. */
  | { is: 'first' | 'here' | 'stays' | 'never' | 'nearly-full' | 'copy-failed' }
  | { is: 'old'; days: number }
  | { is: 'older'; changed: number }
  | {
      is: 'imported';
      added: number;
      copied: number;
      broughtBack: number;
      /** How many of those added went into the trash. */
      trash: number;
    };
export type PageState = {
  signedIn: boolean;
  screen: Screen;
  note: Note | null;
  /** The page opens it once; the next answer has none. */
  hit?: Hit;
};

export type Failure = {
  ok: false;
  why: 'not-allowed' | 'changed' | 'full' | 'disk-full' | 'keychain' | 'failed';
  field?: string;
};
export type Answer = { ok: true; value: unknown } | Failure;

/** What the page may ask the app to do, besides reading and writing entries. */
export type AppActions = {
  state(): PageState;
  show(screen: Screen): void;
  signIn(): void;
  restart(): void;
  copyText(text: string): void;
  closeNote(): void;
  layout?(name: string, value: object, current: () => boolean): Promise<Answer>;
};

class Refused extends Error {}
type Given = Record<string, unknown>;

const KINDS: readonly unknown[] = Object.keys(TABLE);

/** Exactly these fields, or the call is refused. */
export function shaped(
  value: unknown,
  names: string[],
  may: string[] = []
): Given {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Refused();
  const given = value as Given;
  const left = Object.keys(given).filter((name) => !may.includes(name));
  if (left.sort().join() !== [...names].sort().join()) throw new Refused();
  return given;
}

function kindOf(value: unknown): Kind {
  if (!KINDS.includes(value)) throw new Refused();
  return value as Kind;
}
/**
 * Every call for all kinds asks this first: is it a kind of another app? One
 * that is closed is refused here, so that no call can forget it.
 */
function isOpen(kind: unknown): kind is string {
  if (!isAppKind(kind)) return false;
  if (kindNamed(kind).closed) throw new Refused();
  return true;
}
function idOf(value: unknown): string {
  if (!isId(value)) throw new Refused();
  return value;
}
function fieldsOf(value: unknown): Given {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Refused();
  return value as Given;
}
/** Only a random one. An import makes the IDs of copies from their content. */
function newId(value: unknown): string {
  const id = idOf(value);
  if (id[14] !== '4') throw new Refused();
  return id;
}
/**
 * Whether the page has added this one already. An ID that is in the trash, was
 * moved away or belongs to another kind is refused, and says nothing of it.
 */
function isThere(store: Store, table: string, id: string): boolean {
  const apps = APPS.flatMap(({ kinds }) => kinds.map((kind) => kind.table));
  for (const one of [...Object.values(TABLE), ...apps]) {
    if (!store.hasTable(one)) continue;
    const row = store.db
      .prepare(`SELECT deleted_at, state FROM ${one} WHERE id = ?`)
      .get(id) as { deleted_at: number | null; state: string } | undefined;
    if (!row) continue;
    if (one === table && row.deleted_at === null && row.state === 'here')
      return true;
    throw new NotAllowed('id', 'in use');
  }
  // A list that came in under another ID is still known by this one.
  if (store.again('SELECT 1 FROM list_ids WHERE id = ?').get(id))
    throw new NotAllowed('id', 'in use');
  return false;
}
function numberOf(value: unknown): number {
  if (!Number.isSafeInteger(value)) throw new Refused();
  return Number(value);
}
function dateOf(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Refused();
  return value;
}

/** Only what a screen shows; how the trash works stays inside. */
function shown(row: object | null) {
  if (!row) return null;
  const {
    deleted_on: _on,
    deletion: _with,
    state: _state,
    ...rest
  } = row as Given;
  return rest;
}

function lists(store: Store) {
  return store.db
    .prepare(
      `SELECT id, name, status, colour,
        (SELECT count(*) FROM tasks WHERE list = lists.id AND completed IS NULL
          AND deleted_at IS NULL AND state = 'here') AS open
       FROM lists WHERE deleted_at IS NULL AND state = 'here'
       ORDER BY position, created_at, id`
    )
    .all();
}

/** `show`: "open", "done" or the ID of a list. Without the descriptions. */
function tasks(store: Store, show: unknown) {
  const one = show !== 'open' && show !== 'done';
  const which = one
    ? 'completed IS NULL AND list = ?'
    : `completed IS ${show === 'done' ? 'NOT ' : ''}NULL`;
  const order =
    show === 'done'
      ? 'completed DESC'
      : '"end" IS NULL, "end", position, created_at';
  return store.db
    .prepare(
      `SELECT id, name, list, priority, start, "end", completed FROM tasks
       WHERE ${which} AND deleted_at IS NULL AND state = 'here'
       ORDER BY ${order}, id LIMIT ${MOST_ROWS}`
    )
    .all(...(one ? [idOf(show)] : []));
}

function counts(store: Store) {
  return store.db
    .prepare(
      `SELECT count(*) FILTER (WHERE completed IS NULL) AS open,
        count(*) FILTER (WHERE completed IS NOT NULL) AS done
       FROM tasks WHERE deleted_at IS NULL AND state = 'here'`
    )
    .get();
}

/** The one changed last comes first. Of the text, only what a row shows. */
function notes(store: Store) {
  const rows = store.db
    .prepare(
      `SELECT id, title, archived, substr(text, 1, ${START}) AS text, changed_at
       FROM notes WHERE deleted_at IS NULL AND state = 'here'
       ORDER BY changed_at DESC, id LIMIT ${MOST_ROWS}`
    )
    .all() as Pick<
    NoteEntry,
    'id' | 'title' | 'archived' | 'text' | 'changed_at'
  >[];
  return rows.map(({ id, archived, changed_at, ...note }) => ({
    id,
    archived,
    changed_at,
    ...noteLines(note),
  }));
}

/** Vietnamese order fits English names too, and it knows "đ". */
const BY_NAME = new Intl.Collator('vi', { numeric: true }).compare;

/** By name. Of each, only what a row shows. */
function contacts(store: Store) {
  const rows = store.db
    .prepare(
      `SELECT id, name, company, phones, emails FROM contacts
       WHERE deleted_at IS NULL AND state = 'here'`
    )
    .all() as Pick<Contact, 'id' | 'name' | 'company' | 'phones' | 'emails'>[];
  return rows
    .map(({ id, ...contact }) => ({ id, ...contactLines(contact) }))
    .sort((a, b) => BY_NAME(a.name, b.name) || (a.id < b.id ? -1 : 1))
    .slice(0, MOST_ROWS);
}

type TrashRow = {
  kind: string;
  id: string;
  name: string;
  text: string;
  deleted_at: number;
};
function trash(store: Store) {
  const from = (kind: string, table: string, name: string, text = "''") =>
    `SELECT '${kind}' AS kind, id, ${name} AS name, ${text} AS text, deleted_at
     FROM ${table} WHERE deleted_at IS NOT NULL AND state = 'here'`;
  const all = [
    from('list', 'lists', 'name'),
    from('task', 'tasks', 'name'),
    from('event', 'events', 'title'),
  ];
  if (store.has('note'))
    all.push(from('note', 'notes', 'title', `substr(text, 1, ${START})`));
  // Whoever has no name is called what their row says.
  if (store.has('contact'))
    all.push(
      from(
        'contact',
        'contacts',
        "coalesce(nullif(trim(name), ''), nullif(trim(company), ''), nullif(phones, ''), emails)"
      )
    );
  for (const { kinds } of APPS)
    for (const { kind, table, name, closed } of kinds)
      if (!closed && store.hasTable(table)) all.push(from(kind, table, name));
  const rows = store.db
    .prepare(
      `SELECT * FROM (${all.join(' UNION ALL ')})
       ORDER BY deleted_at DESC, kind, id LIMIT ${MOST_ROWS}`
    )
    .all() as TrashRow[];
  return rows.map(({ text, ...row }) => {
    if (row.kind === 'note')
      return { ...row, name: noteLines({ title: row.name, text }).name };
    if (row.kind !== 'contact') return row;
    return { ...row, name: row.name.trim().split('\n', 1)[0] ?? '' };
  });
}

const without = ({ description: _long, ...event }: Event) => shown(event);

/** Before the first entry there is no store, and nothing is made for a look. */
const EMPTY = {
  lists: [],
  tasks: [],
  events: [],
  counts: { open: 0, done: 0 },
  notes: [],
  contacts: [],
  trash: [],
};

type Mac = Pick<ThisMac, 'store' | 'storeToWrite'>;
type Call = (mac: Mac, app: AppActions, given: Given) => unknown;

/** `may`: fields that a page can leave out. */
const CALLS: Record<string, { fields: string[]; may?: string[]; run: Call }> = {
  state: { fields: [], run: (_mac, app) => app.state() },
  show: {
    fields: ['screen'],
    run(_mac, app, { screen }) {
      if (!SCREENS.includes(screen)) throw new Refused();
      app.show(screen as Screen);
    },
  },
  lists: {
    fields: [],
    run: ({ store }) => (store ? lists(store) : EMPTY.lists),
  },
  counts: {
    fields: [],
    run: ({ store }) => (store ? counts(store) : EMPTY.counts),
  },
  tasks: {
    fields: ['show'],
    run: ({ store }, _app, { show }) =>
      store ? tasks(store, show) : EMPTY.tasks,
  },
  events: {
    fields: ['from', 'to', 'first', 'last'],
    run({ store }, _app, given) {
      const range = {
        from: numberOf(given.from),
        to: numberOf(given.to),
        first: dateOf(given.first),
        last: dateOf(given.last),
      };
      const days = (Date.parse(range.last) - Date.parse(range.first)) / DAY;
      if (
        range.to - range.from > LONGEST_RANGE ||
        !(days * DAY <= LONGEST_RANGE)
      )
        throw new Refused();
      return store
        ? store.events(range).slice(0, MOST_ROWS).map(without)
        : EMPTY.events;
    },
  },
  notes: {
    fields: [],
    run: ({ store }) => (store?.has('note') ? notes(store) : EMPTY.notes),
  },
  contacts: {
    fields: [],
    run: ({ store }) =>
      store?.has('contact') ? contacts(store) : EMPTY.contacts,
  },
  search: {
    fields: ['typed'],
    run({ store }, _app, { typed }): Promise<Found[] | null> | Found[] {
      if (typeof typed !== 'string' || typed.length > LONGEST_SEARCH)
        throw new Refused();
      return store ? search(store, typed) : [];
    },
  },
  findContacts: {
    fields: ['typed'],
    run({ store }, _app, { typed }): Promise<Found[] | null> | Found[] {
      if (typeof typed !== 'string' || typed.length > LONGEST_SEARCH)
        throw new Refused();
      return store ? search(store, typed, 'contact') : [];
    },
  },
  trash: {
    fields: [],
    run: ({ store }) => (store ? trash(store) : EMPTY.trash),
  },
  find: {
    fields: ['kind', 'typed'],
    run({ store }, _app, { kind, typed }) {
      if (typeof typed !== 'string' || typed.length > LONGEST_SEARCH)
        throw new Refused();
      const which = isOpen(kind) ? kind : kindOf(kind);
      return store ? search(store, typed, which) : [];
    },
  },
  versions: {
    fields: ['kind', 'id'],
    run: ({ store }, _app, { kind, id }) =>
      isOpen(kind) && store ? versions(store, kind, idOf(id)) : [],
  },
  readVersion: {
    fields: ['kind', 'id', 'version'],
    run: ({ store }, _app, { kind, id, version }) =>
      isOpen(kind) && store
        ? readVersion(store, kind, idOf(id), numberOf(version))
        : null,
  },
  useVersion: {
    fields: ['kind', 'id', 'version'],
    async run(mac, _app, { kind, id, version }) {
      if (!isOpen(kind)) throw new Refused();
      const [which, number] = [idOf(id), numberOf(version)];
      const store = await mac.storeToWrite();
      return answer(kind, useVersion(store, kind, which, number));
    },
  },
  changeSeen: {
    fields: ['kind', 'id', 'fields', 'seen'],
    async run(mac, _app, { kind, id, fields, seen }) {
      if (!isOpen(kind)) throw new Refused();
      const [what, which, at] = [kind, idOf(id), numberOf(seen)];
      const store = await mac.storeToWrite();
      return answer(
        what,
        changeEntry(store, what, which, fieldsOf(fields), at)
      );
    },
  },
  read: {
    fields: ['kind', 'id'],
    run: ({ store }, _app, { kind, id }) =>
      shown(
        (isOpen(kind)
          ? store && readEntry(store, kind, idOf(id))
          : store?.read(kindOf(kind), idOf(id))) ?? null
      ),
  },
  add: {
    fields: ['kind', 'fields'],
    // Chosen by the page, so adding again after a lost answer adds nothing.
    may: ['id'],
    async run(mac, _app, { kind, fields, id }) {
      const own = id === undefined ? undefined : newId(id);
      if (isOpen(kind)) {
        const [app, sent] = [kind, fieldsOf(fields)];
        const place = await mac.storeToWrite();
        const there =
          own &&
          isThere(place, kindNamed(app).table, own) &&
          readEntry(place, app, own);
        if (there) return answer(app, there);
        return answer(app, addEntry(place, app, sent, own));
      }
      const [what, given] = [kindOf(kind), fieldsOf(fields)];
      const store = await mac.storeToWrite();
      if (own && isThere(store, TABLE[what], own))
        return shown(store.read(what, own));
      // The page can't know a list before the first entry has made one.
      if (what === 'task' && given.list === null)
        given.list = store.lists()[0]?.id;
      return shown(store.add(what, given, own));
    },
  },
  change: {
    fields: ['kind', 'id', 'fields'],
    async run(mac, _app, { kind, id, fields }) {
      if (isOpen(kind)) {
        const [app, one, sent] = [kind, idOf(id), fieldsOf(fields)];
        const place = await mac.storeToWrite();
        return answer(app, changeEntry(place, app, one, sent));
      }
      const [what, which] = [kindOf(kind), idOf(id)];
      const store = await mac.storeToWrite();
      return shown(store.change(what, which, fieldsOf(fields)));
    },
  },
  done: {
    fields: ['id', 'done'],
    async run(mac, _app, { id, done }) {
      const store = await mac.storeToWrite();
      const completed = done === true ? Date.now() : null;
      return shown(store.change('task', idOf(id), { completed }));
    },
  },
  remove: {
    fields: ['kind', 'id'],
    async run(mac, _app, { kind, id }) {
      const which = idOf(id);
      if (isOpen(kind))
        return removeEntry(await mac.storeToWrite(), kind, which);
      return (await mac.storeToWrite()).remove(kindOf(kind), which);
    },
  },
  bringBack: {
    fields: ['kind', 'id'],
    async run(mac, _app, { kind, id }) {
      const which = idOf(id);
      if (isOpen(kind))
        return bringBackEntry(await mac.storeToWrite(), kind, which);
      return (await mac.storeToWrite()).bringBack(kindOf(kind), which);
    },
  },
  signIn: { fields: [], run: (_mac, app) => app.signIn() },
  restart: { fields: [], run: (_mac, app) => app.restart() },
  closeNote: { fields: [], run: (_mac, app) => app.closeNote() },
  copyText: {
    fields: ['text'],
    run(_mac, app, { text }) {
      if (typeof text !== 'string' || text.length > LONGEST_COPY)
        throw new Refused();
      app.copyText(text);
    },
  },
};
/** The calls that an app brings along, each as one step in the store. */
for (const { calls, kinds, tables = [] } of APPS)
  for (const [name, call] of Object.entries(calls)) {
    if (Object.hasOwn(CALLS, name)) throw new Error(`Two calls named ${name}`);
    CALLS[name] = {
      fields: [...call.fields],
      async run(mac, _app, sent) {
        const given = call.ask ? { ...sent, ...(await call.ask(sent)) } : sent;
        const table = kinds[0]?.table ?? tables[0] ?? '';
        const { read, write } = call;
        if (read)
          return mac.store?.hasTable(table)
            ? read(mac.store, given)
            : call.empty;
        if (!write) return call.empty;
        const { adds } = call;
        const own = adds ? newId(given.id) : null;
        // Refused before a planner is made for it. One that is there is open by
        // now, because `createCalls` waits for that.
        if (adds && !mac.store?.hasTable(adds)) throw new Refused();
        const store = await mac.storeToWrite();
        // Another planner may have been opened meanwhile.
        if (adds && own) {
          if (!store.hasTable(adds)) throw new Refused();
          isThere(store, adds, own);
        }
        return store.writeNew((at) => write(store, given, at));
      },
    };
  }

/** These need no planner. The app may be about to show a message instead. */
const ALONE = new Set(['state', 'show', 'signIn', 'restart', 'copyText']);

/** The reason for the screen, never a text from inside the app. */
export function failure(error: unknown): Failure {
  if (error instanceof NotAllowed)
    return { ok: false, why: 'not-allowed', field: error.field };
  if (error instanceof Changed) return { ok: false, why: 'changed' };
  if (error instanceof StoreFull) return { ok: false, why: 'full' };
  if (error instanceof KeychainRefused) return { ok: false, why: 'keychain' };
  const { code } = (error ?? {}) as { code?: string };
  if (code === 'SQLITE_FULL' || code === 'ENOSPC')
    return { ok: false, why: 'disk-full' };
  return { ok: false, why: 'failed' };
}

/** Answers the calls of the page. Everything it sends is checked here. */
export function createCalls(mac: ThisMac, app: AppActions, clock = Date.now) {
  let recent: number[] = [];
  /** The Keychain refused. Until then, the page has no reason to restart. */
  let isLocked = false;
  return async (
    name: unknown,
    value: unknown,
    /** Asked directly before a change. False: nothing is written. */
    mayWrite = () => true
  ): Promise<Answer> => {
    const now = clock();
    recent = recent.filter((at) => now - at < RATE.within);
    if (recent.length >= RATE.calls) return { ok: false, why: 'failed' };
    recent.push(now);
    try {
      if ((name === 'homeLayout' || name === 'customizeHome') && app.layout) {
        const args = shaped(
          value,
          name === 'homeLayout' ? [] : ['revision', 'layout'],
          []
        );
        if ((await mac.situation()).is !== 'ready' || !mayWrite())
          throw new Refused();
        return await app.layout(name, args, mayWrite);
      }
      if (typeof name !== 'string' || !Object.hasOwn(CALLS, name))
        throw new Refused();
      if (name === 'restart' && !isLocked) throw new Refused();
      const { fields, may, run } = CALLS[name] as (typeof CALLS)[string];
      const given = shaped(value, fields, may);
      // Every change goes through here, and none waits once it has the store.
      const guarded: Mac = {
        get store() {
          return mac.store;
        },
        async storeToWrite() {
          // Asked before as well, because this can make a new place.
          const ask = () => {
            if (!mayWrite()) throw new Error('The app was locked before this');
          };
          ask();
          const store = await mac.storeToWrite();
          ask();
          return store;
        },
      };
      // Until the app knows what is there, nothing may look empty.
      if (!ALONE.has(name) && (await mac.situation()).is !== 'ready')
        return { ok: false, why: 'failed' };
      return { ok: true, value: (await run(guarded, app, given)) ?? null };
    } catch (error) {
      if (error instanceof Refused) console.warn('[this-mac] Refused a call');
      if (error instanceof KeychainRefused) isLocked = true;
      return failure(error);
    }
  };
}
