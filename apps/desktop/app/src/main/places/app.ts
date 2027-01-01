import type {
  Fields,
  NotSaved,
  Row,
  Value,
} from '../../shared/places/contract.ts';

/** Where the part of the website lies that answers. Nothing else is asked. */
const ON = {
  web: '',
  calendar: '/calendar',
  finance: '/finance',
  forms: '/forms',
  tasks: '/tasks',
} as const;
export type On = keyof typeof ON;

/** What a value in an address has to be. A list names the only ones allowed. */
export type Part =
  | 'id'
  | 'moment'
  | 'date'
  | 'count'
  | 'cursor'
  | 'text'
  | readonly string[];

export type Route = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  on: On;
  /** The shared code alone fills in ":workspace". */
  path: `/api/v1/${string}` | `/api/workspaces/:workspace/${string}`;
  /** The other names with a colon. Each is an ID, a date or a fixed word. */
  parts?: Readonly<Record<string, Part>>;
  /** What is null or left out is not in the address. */
  query?: Readonly<Record<string, Part>>;
  /** Lists that ask it at the same moment get one answer. Only to read. */
  isShared?: true;
};
/** All that an app may ask. A new line in here needs a security review. */
export type Routes = Readonly<Record<string, Route>>;

/** Asks one of the app's own routes, by its name. Throws if it isn't a yes. */
export type AskRoute = {
  (
    route: string,
    given?: Fields,
    body?: Record<string, unknown>
  ): Promise<unknown>;
  /**
   * The same for a route that only reads, with the website's own time in
   * milliseconds. Null: nobody can say whether the answer was made just now.
   */
  dated(
    route: string,
    given?: Fields
  ): Promise<{ value: unknown; at: number | null }>;
  /** To look whether an answer is really about it. No page gets it. */
  readonly workspace: string;
  /** From the account’s own workspace list, never a page argument. */
  readonly isPersonal?: boolean;
  /** To tell which entries are their own. No page gets it either. */
  readonly person: string;
};

/** An entry as the website has it now. */
export type Loaded = {
  id: string;
  fields: Fields;
  cannot?: Row['cannot'];
  locked?: Row['locked'];
  inTrash?: boolean;
  /**
   * For the app's own `change`, such as a revision or the parts of a text that
   * this app doesn't know. No page ever gets it.
   */
  inside?: unknown;
};

/**
 * One kind of entry. Each of the four acts sends exactly one request that
 * writes, and may read as much as it needs before it.
 */
export type PlaceKind = {
  /** Null: it isn't there, or this person may not see it. */
  load(ask: AskRoute, id: string): Promise<Loaded | null>;
  /** Fields that count as one, such as a start and an end. */
  together?: readonly (readonly string[])[];
  /**
   * Who sees that somebody else was first. `app`: only the look just before,
   * so a change in the same instant can still be replaced, as on the website.
   */
  notices: 'website' | 'app';
  /** Throws `NotValid` for a value that the website would not take. */
  check?(fields: Fields, act: 'add' | 'change'): void;
  /** Gives back the new ID. `request` is new for each click. */
  add?(ask: AskRoute, fields: Fields, request: string): Promise<string>;
  /**
   * After a lost answer: the ID of what `add` made with this `request`, if the
   * website can say it. Without this the person has to look.
   */
  added?(ask: AskRoute, request: string): Promise<string | null>;
  /** `now` was read a moment ago, and is what the person has seen. */
  change?(ask: AskRoute, now: Loaded, fields: Fields): Promise<void>;
  remove?(ask: AskRoute, now: Loaded): Promise<void>;
  bringBack?(ask: AskRoute, now: Loaded): Promise<void>;
  /** What a no of the website means, if it isn't the usual. */
  means?(status: number, code: string | null): NotSaved | 'changed' | null;
};

export type PlaceList = {
  /** The page has to send exactly these. Any of them may be null. */
  given: Readonly<Record<string, Part>>;
  run(
    ask: AskRoute,
    given: Fields
  ): Promise<{ rows: (Loaded & { kind: string })[]; next: string | null }>;
};

export type PlaceApp = {
  app: string;
  routes: Routes;
  lists: Readonly<Record<string, PlaceList>>;
  kinds: Readonly<Record<string, PlaceKind>>;
};

export class NotValid extends Error {
  readonly field: string;
  constructor(field: string) {
    super('Not a value for this field');
    this.field = field;
  }
}

const PATH = /^\/api\/(?:v1|workspaces\/:workspace)\/(?::?[\w-]+\/)*:?[\w-]+$/;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?Z$/;
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

export function isPart(part: Part, value: Value): boolean {
  if (part === 'count')
    return Number.isSafeInteger(value) && Number(value) >= 0;
  if (typeof value !== 'string') return false;
  if (part === 'id') return isUuid(value);
  if (part === 'date') return DATE.test(value);
  if (part === 'moment')
    return MOMENT.test(value) && !Number.isNaN(Date.parse(value));
  if (part === 'cursor') return value.length > 0 && value.length <= 1_000;
  if (part === 'text') return value.length > 0 && value.length <= 200;
  return part.includes(value);
}

/** The address of a route for this workspace. Throws unless all of it fits. */
export function addressOf(
  { on, path, parts = {}, query = {} }: Route,
  workspace: string,
  given: Fields
): string {
  if (!isUuid(workspace)) throw new Error('Not a workspace');
  const left = new Set(Object.keys(given));
  const take = (name: string, part: Part | undefined): string | null => {
    left.delete(name);
    const value = given[name] ?? null;
    if (value === null) return null;
    if (!part || !isPart(part, value)) throw new NotValid(name);
    return String(value);
  };
  const filled = path.replace(/:(\w+)/g, (_all, name: string) => {
    if (name === 'workspace') return workspace;
    const value = take(name, parts[name]);
    // An empty one, or one of dots, would lead to another route.
    if (value === null || /^\.*$/.test(value)) throw new NotValid(name);
    return encodeURIComponent(value);
  });
  const asked = new URLSearchParams();
  for (const [name, part] of Object.entries(query)) {
    const value = take(name, part);
    if (value !== null) asked.set(name, value);
  }
  if (left.size > 0) throw new Error('A value that the route does not take');
  const search = asked.size > 0 ? `?${asked}` : '';
  return `${ON[on]}${filled}${search}`;
}

/** At the start of the app, so that a mistake shows in its first test. */
export function checkApp({ app, routes, lists, kinds }: PlaceApp): void {
  if (!/^[a-z]+$/.test(app)) throw new Error('Not a name for an app');
  for (const [name, route] of Object.entries(routes)) {
    const names = [...route.path.matchAll(/:(\w+)/g)].map(([, one]) => one);
    const own = names.filter((one) => one !== 'workspace').sort();
    const known = Object.keys(route.parts ?? {}).sort();
    const isFixed = PATH.test(route.path);
    if (!isFixed || !names.includes('workspace') || own.join() !== known.join())
      throw new Error(`Not a route of a workspace: ${app}.${name}`);
    // A free text could lead to another route, so it stands behind the "?".
    for (const part of Object.values(route.parts ?? {}))
      if (typeof part === 'string' && !['id', 'date'].includes(part))
        throw new Error(`Not a part of a path: ${app}.${name}`);
  }
  if (Object.keys(lists).length === 0 || Object.keys(kinds).length === 0)
    throw new Error(`Nothing to show in ${app}`);
}
