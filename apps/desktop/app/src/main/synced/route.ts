import { type Answer, createCalls } from '../this-mac/calls.ts';
import { isId } from '../this-mac/fields.ts';
import type { Connection, Left } from './account.ts';
import type { Keep } from './outbox.ts';
import { type Fields, isKind, type Kind } from './protocol.ts';
import type { SyncedStore } from './store.ts';
import type { Problem } from './workspace.ts';

/** What the page shows about the sync, all of it from one moment. */
export type SyncView = {
  /** Another number means that something is new. */
  news: number;
  /** Null while nobody is signed in here. */
  person: string | null;
  /** The account and the workspace that Tasks shows, as one word. */
  place: string | null;
  /** Work is on the disk that can't be opened now. */
  isUnreadable: boolean;
  people: { id: string; name: string }[];
  /** The workspace that Tasks shows. Null: only on this Mac. */
  at: string | null;
  places: { id: string; name: string; isReady: boolean }[];
  connection: Connection;
  isSyncing: boolean;
  /** Turned off by the person, to try how it works without a connection. */
  isOffline: boolean;
  /** Changes that are saved here and not on the server yet. */
  waiting: number;
  problems: Problem[];
};

/** Who is signed in, and what they have here. */
export type Sessions = {
  view(): SyncView;
  /** Resolves when something is newer than that, or after a while. */
  after(news: number): Promise<void>;
  readonly at: string | null;
  goTo(place: string | null): void;
  /** A workspace of the account that is signed in now, as in the view. */
  word(place: string | null): string | null;
  stores(): { id: string; store: SyncedStore }[];
  syncNow(): Promise<void>;
  choose(change: string, keep: Keep, version: string): boolean;
  signIn(person: string): Promise<boolean>;
  signOut(): Promise<Left>;
  setOffline(is: boolean): void;
};

const KEEP: Keep[] = ['mine', 'theirs', 'discard'];
type Calls = ReturnType<typeof createCalls>;
type Own = (sessions: Sessions, given: Fields) => unknown;
class Refused extends Error {}
const no = (): never => {
  throw new Refused();
};

/** Each with the fields that it takes. Any other is refused. */
const OWN: Record<string, { fields: string[]; writes?: true; run: Own }> = {
  sync: { fields: [], run: (all) => all.view() },
  syncAfter: {
    fields: ['news'],
    async run(all, { news }) {
      await all.after(Number.isSafeInteger(news) ? Number(news) : no());
      return all.view();
    },
  },
  syncPlace: {
    fields: ['place'],
    run(all, { place }) {
      const isThere = all.view().places.some(({ id }) => id === place);
      if (place !== null && !isThere) no();
      all.goTo(place as string | null);
    },
  },
  syncNow: { fields: [], run: (all) => all.syncNow() },
  syncChoose: {
    fields: ['change', 'keep', 'version'],
    writes: true,
    run(all, { change, keep, version }) {
      const isKnown = isId(change) && KEEP.includes(keep as Keep);
      if (!isKnown || typeof version !== 'string') return no();
      return all.choose(change, keep as Keep, version);
    },
  },
  /** What a field showed before somebody began to write in it. */
  syncSaw: {
    fields: ['kind', 'id', 'fields'],
    run(all, { kind, id, fields }) {
      if (!isKind(kind) || !isId(id) || typeof fields !== 'object') no();
      holding(all, kind as Kind, id)?.store.saw(
        kind as Kind,
        id as string,
        (fields ?? {}) as Fields
      );
    },
  },
  /** Whether an open entry is older than what came from elsewhere. */
  syncStale: {
    fields: ['kind', 'id'],
    run(all, { kind, id }) {
      if (!isKind(kind) || !isId(id)) return no();
      return holding(all, kind, id)?.store.isStale(kind, id) ?? false;
    },
  },
  syncSignIn: {
    fields: ['person'],
    writes: true,
    run: (all, { person }) =>
      all.signIn(typeof person === 'string' ? person : no()),
  },
  syncSignOut: { fields: [], writes: true, run: (all) => all.signOut() },
  syncOffline: {
    fields: ['is'],
    run: (all, { is }) => all.setOffline(is === true),
  },
};

function holding(all: Sessions, kind: Kind, id: unknown) {
  if (!isId(id)) return undefined;
  return all.stores().find(({ store }) => store.holds(kind, id));
}

const failed = (): Answer => ({ ok: false, why: 'failed' });

/** The lists of the Tasks screen. The others are always about this Mac. */
const SHOWN = new Set(['lists', 'counts', 'tasks', 'trash']);
const ONE = new Set(['read', 'change', 'remove', 'bringBack']);

/**
 * Takes the place of `createCalls`. The page asks the same as ever, and each
 * question goes to the store that holds the entry: the one of this Mac, or the
 * one of a workspace. An entry never goes from one to the other here.
 */
export function syncedCalls(sessions: Sessions): typeof createCalls {
  return (mac, app, clock) => {
    const local = createCalls(mac, app, clock);
    const made = new Map<string, Calls>();
    const storeOf = (place: string) =>
      sessions.stores().find(({ id }) => id === place)?.store ?? null;
    const callsOf = (place: string): Calls => {
      const known = made.get(place);
      if (known) return known;
      const calls = createCalls(
        {
          get store() {
            return storeOf(place);
          },
          async storeToWrite() {
            const store = storeOf(place);
            if (!store) throw new Error('This workspace is closed');
            return store;
          },
          // Not ready is an error for the page, and never an empty list.
          situation: async () =>
            storeOf(place) ? { is: 'ready' } : { is: 'closed' },
        },
        app,
        clock
      );
      made.set(place, calls);
      return calls;
    };
    /** What the page shows, by its own word. */
    let screen: unknown = 'home';

    const placeFor = (name: string, given: Fields): string | null => {
      const chosen = screen === 'tasks' ? sessions.at : null;
      if (SHOWN.has(name)) return chosen;
      const { kind, id } = given;
      if (name === 'done') return holding(sessions, 'task', id)?.id ?? null;
      if (!isKind(kind)) return null;
      if (ONE.has(name)) return holding(sessions, kind, id)?.id ?? null;
      if (name !== 'add') return null;
      const { list } = (given.fields ?? {}) as Fields;
      if (kind === 'list' || list === null) return chosen;
      return holding(sessions, 'list', list)?.id ?? null;
    };

    const own = async (
      name: string,
      given: Fields,
      mayWrite: () => boolean
    ): Promise<Answer> => {
      const { fields, writes, run } = OWN[name] as (typeof OWN)[string];
      try {
        if (Object.keys(given).sort().join() !== [...fields].sort().join())
          no();
        if (writes && !mayWrite()) return failed();
        return { ok: true, value: (await run(sessions, given)) ?? null };
      } catch (error) {
        console.warn('[synced] A call failed', (error as Error).name);
        return failed();
      }
    };

    return async (name, value, mayWrite = () => true) => {
      const given = (
        typeof value === 'object' && value !== null ? value : {}
      ) as Fields;
      if (typeof name !== 'string') return local(name, value, mayWrite);
      if (Object.hasOwn(OWN, name)) return own(name, given, mayWrite);
      // At once: the page asks for the lists of the next screen already.
      if (name === 'show') screen = given.screen;
      const place = placeFor(name, given);
      const { place: meant, ...bare } = given;
      const isMeant = name === 'add' && meant !== undefined;
      const { kind, id } = given;
      // Already there: only the answer to the first try got lost.
      const known =
        name === 'add' && isKind(kind) ? holding(sessions, kind, id) : null;
      const isAgain = known?.store;
      const goal = known ? known.id : place;
      // Where the person began it. It goes there, or nowhere.
      if (isMeant && meant !== sessions.word(goal)) {
        // It is open, and has no such list. So nothing was saved for certain.
        const isOpen = sessions
          .stores()
          .some((one) => sessions.word(one.id) === meant);
        return isOpen && place === null
          ? { ok: false, why: 'not-allowed' }
          : failed();
      }
      if (name === 'done' && mayWrite())
        holding(sessions, 'task', id)?.store.sawDone(id as string);
      const answer = await (goal === null ? local : callsOf(goal))(
        name,
        isMeant ? bare : value,
        mayWrite
      );
      if (!answer.ok) return answer;
      if (isAgain)
        isAgain.addedAgain(kind as Kind, id as string, given.fields as Fields);
      if (name === 'state') {
        const state = answer.value as Fields;
        screen = state.screen;
        return { ok: true, value: { ...state, synced: true } };
      }
      if (name === 'read' && place !== null && answer.value !== null)
        storeOf(place)?.saw(
          given.kind as Kind,
          given.id as string,
          answer.value as Fields
        );
      return answer;
    };
  };
}
