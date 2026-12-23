import { isId, NotAllowed } from './fields.ts';
import { KeychainRefused } from './keys.ts';
import { type Event, type Kind, type Store, StoreFull } from './store.ts';
import type { ThisMac } from './this-mac.ts';

/** What a screen may show at once. */
const MOST_ROWS = 2_000;
const DAY = 86_400_000;
/** Six weeks and a bit: the largest month view. */
const LONGEST_RANGE = 45 * DAY;
const LONGEST_COPY = 120_000;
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
};

export type Failure = {
  ok: false;
  why: 'not-allowed' | 'full' | 'disk-full' | 'keychain' | 'failed';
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
};

class Refused extends Error {}
type Given = Record<string, unknown>;

const KINDS: readonly unknown[] = ['task', 'event', 'list'];

/** Exactly these fields, or the call is refused. */
function shaped(value: unknown, names: string[]): Given {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Refused();
  const given = value as Given;
  if (Object.keys(given).sort().join() !== [...names].sort().join())
    throw new Refused();
  return given;
}

function kindOf(value: unknown): Kind {
  if (!KINDS.includes(value)) throw new Refused();
  return value as Kind;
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

function trash(store: Store) {
  return store.db
    .prepare(
      `SELECT * FROM (
        SELECT 'list' AS kind, id, name, deleted_at FROM lists
          WHERE deleted_at IS NOT NULL AND state = 'here'
        UNION ALL SELECT 'task', id, name, deleted_at FROM tasks
          WHERE deleted_at IS NOT NULL AND state = 'here'
        UNION ALL SELECT 'event', id, title, deleted_at FROM events
          WHERE deleted_at IS NOT NULL AND state = 'here')
       ORDER BY deleted_at DESC, kind, id LIMIT ${MOST_ROWS}`
    )
    .all();
}

const without = ({ description: _long, ...event }: Event) => shown(event);

/** Before the first entry there is no store, and nothing is made for a look. */
const EMPTY = {
  lists: [],
  tasks: [],
  events: [],
  counts: { open: 0, done: 0 },
  trash: [],
};

type Call = (mac: ThisMac, app: AppActions, given: Given) => unknown;

const CALLS: Record<string, { fields: string[]; run: Call }> = {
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
  trash: {
    fields: [],
    run: ({ store }) => (store ? trash(store) : EMPTY.trash),
  },
  read: {
    fields: ['kind', 'id'],
    run: ({ store }, _app, { kind, id }) =>
      shown(store?.read(kindOf(kind), idOf(id)) ?? null),
  },
  add: {
    fields: ['kind', 'fields'],
    async run(mac, _app, { kind, fields }) {
      const [what, given] = [kindOf(kind), fieldsOf(fields)];
      const store = await mac.storeToWrite();
      // The page can't know a list before the first entry has made one.
      if (what === 'task' && given.list === null)
        given.list = store.lists()[0]?.id;
      return shown(store.add(what, given));
    },
  },
  change: {
    fields: ['kind', 'id', 'fields'],
    async run(mac, _app, { kind, id, fields }) {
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
    run: async (mac, _app, { kind, id }) =>
      (await mac.storeToWrite()).remove(kindOf(kind), idOf(id)),
  },
  bringBack: {
    fields: ['kind', 'id'],
    run: async (mac, _app, { kind, id }) =>
      (await mac.storeToWrite()).bringBack(kindOf(kind), idOf(id)),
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
/** These need no planner. The app may be about to show a message instead. */
const ALONE = new Set(['state', 'show', 'signIn', 'restart', 'copyText']);

/** The reason for the screen, never a text from inside the app. */
function failure(error: unknown): Failure {
  if (error instanceof NotAllowed)
    return { ok: false, why: 'not-allowed', field: error.field };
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
  return async (name: unknown, value: unknown): Promise<Answer> => {
    const now = clock();
    recent = recent.filter((at) => now - at < RATE.within);
    if (recent.length >= RATE.calls) return { ok: false, why: 'failed' };
    recent.push(now);
    try {
      if (typeof name !== 'string' || !Object.hasOwn(CALLS, name))
        throw new Refused();
      if (name === 'restart' && !isLocked) throw new Refused();
      const { fields, run } = CALLS[name] as (typeof CALLS)[string];
      const given = shaped(value, fields);
      // Until the app knows what is there, nothing may look empty.
      if (!ALONE.has(name) && (await mac.situation()).is !== 'ready')
        return { ok: false, why: 'failed' };
      return { ok: true, value: (await run(mac, app, given)) ?? null };
    } catch (error) {
      if (error instanceof Refused) console.warn('[this-mac] Refused a call');
      if (error instanceof KeychainRefused) isLocked = true;
      return failure(error);
    }
  };
}
