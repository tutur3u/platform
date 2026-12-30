import { randomUUID } from 'node:crypto';
import type {
  HomeChat,
  HomeEvent,
  HomePart,
  HomeState,
  HomeTask,
  Ticked,
} from '../../shared/home.ts';
import { Refused, TooLarge } from '../account-web.ts';
import type { Library } from '../libraries/list.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { ChatRow, EventRow, Found, TaskRow } from './read.ts';

/** For whom something is asked. Over: nobody needs the answer any more. */
export type For = {
  person: string;
  library: Library;
  /** Cuts off only what can't renew the sign-in. */
  stop: AbortSignal;
  /** Somebody wants to see Home now. Otherwise the sign-in stays as it is. */
  mayRenew: boolean;
  /** Asked right before anything is sent. */
  isCurrent(): boolean;
};

/** Asks the account. Each throws if there is no answer. */
export type HomeSource = {
  events(ask: For): Promise<Found<EventRow>>;
  chats(ask: For): Promise<Found<ChatRow>>;
  /** Null while only the website shows them. */
  tasks: {
    /** `isLarge`: the account had to send far more than Home needs. */
    list(ask: For): Promise<Found<TaskRow> & { isLarge: boolean }>;
    /**
     * Never asked twice: the first one may have worked. Null while only the
     * website ticks them off.
     */
    tick: ((task: TaskRow, ask: For) => Promise<Ticked>) | null;
  } | null;
};

/** What a click on Home leads to. Main builds the address from it. */
export type Target =
  | { what: 'event'; event: EventRow; library: Library }
  | { what: 'task'; task: TaskRow }
  | { what: 'chat' }
  | { what: 'unread'; app: string }
  | { what: 'see'; see: 'calendar' | 'tasks' | 'mira'; library: Library };

export type HomeHost = {
  source: HomeSource;
  changed(scopeChanged?: boolean): void;
  /** False in offline mode, and while the person has chosen this Mac. */
  mayAsk(): boolean;
  /** Home is in front. Otherwise it asks for nothing new by itself. */
  isSeen(): boolean;
  name(): string;
  /** From the one place that knows. Home never asks the account for it. */
  unread(): readonly { app: string; count: number }[] | null;
  clock?: () => number;
};

const GAP_MS = 60_000;
const EVERY_MS = 5 * 60_000;
/** After this many workspaces, the one that was open longest ago goes. */
const MOST_KEPT = 8;

type Part<Row> =
  | { status: 'loading' | 'failed' | 'denied' | 'elsewhere' }
  | (Found<Row> & { status: 'known'; isOld: boolean });
type Kept = {
  askedAt: number;
  /** Home asked by itself, and an answer is missing. */
  isShort: boolean;
  /** Until then, a long answer isn't asked for again, except after a tick. */
  tasksRestTill: number;
  /** The day that the agenda is of. */
  day: string;
  events: Part<EventRow>;
  tasks: Part<TaskRow>;
  chats: Part<ChatRow>;
};

const LOADING = { status: 'loading' } as const;
const ELSEWHERE = { status: 'elsewhere' } as const;
const nothing = (): Kept => ({
  askedAt: -Infinity,
  isShort: false,
  tasksRestTill: -Infinity,
  day: '',
  events: LOADING,
  tasks: LOADING,
  chats: LOADING,
});
const dayOf = (at: number) => new Date(at).toDateString();

function shown<Row, Shown>(
  part: Part<Row>,
  show: (row: Row) => Shown
): HomePart<Shown> {
  if (part.status !== 'known') return { status: part.status };
  const { rows, total, isOld } = part;
  return { status: 'known', rows: rows.map(show), total, isOld };
}

/** What stays when a question brought nothing. */
function without<Row>(part: Part<Row>, error: unknown): Part<Row> {
  // The person may not see it, so what was known of it goes too.
  if (error instanceof Refused && error.status === 403)
    return { status: 'denied' };
  return part.status === 'known'
    ? { ...part, isOld: true }
    : { status: 'failed' };
}

/**
 * What Home shows, for the person who is signed in and the workspace that is
 * open. It stays in memory only, and never in a log. Nothing is left of it
 * after a lock, a sign-out or a change of account.
 */
export class Home {
  readonly #host: HomeHost;
  readonly #clock: () => number;
  readonly #stopLockNews: () => void;
  readonly #timer: NodeJS.Timeout;
  #session = randomUUID();
  get layoutScope() {
    const now = this.#now();
    return now && !this.#isClosed
      ? {
          person: now.person,
          workspace: now.library.id,
          session: this.#session,
        }
      : null;
  }

  #person: string | null = null;
  #library: Library | null = null;
  /** The sign-in is changing. Until it has settled, nobody is known. */
  #isUnsure = false;
  /** Switched off for good. Whatever comes now is too late. */
  #isClosed = false;
  /** By the id of the workspace, for this person only. */
  readonly #kept = new Map<string, Kept>();
  /** For this workspace only: what a row is, and the key it has. */
  readonly #keys = new Map<string, string>();
  #round: { stop: AbortController; mayRenew: boolean } | null = null;
  /** Somebody has come to see Home, and no round has begun since then. */
  #isWanted = false;
  readonly #ticking = new Set<string>();
  readonly #onForget = new Set<() => void>();

  constructor(host: HomeHost) {
    this.#host = host;
    this.#clock = host.clock ?? Date.now;
    this.#stopLockNews = onLockNews(() => {
      if (isLocked()) return this.#forget();
      this.wanted();
      void this.look();
    });
    this.#timer = setInterval(() => void this.look(), EVERY_MS);
    this.#timer.unref();
  }

  /** Null: there is nothing to show, and nobody to show it to. */
  get state(): HomeState | null {
    const now = this.#now();
    if (!now) return null;
    const { library, kept } = now;
    const isToday = kept.day === dayOf(this.#clock());
    return {
      layoutSession: this.#session,
      person: this.#host.name(),
      workspace: library.name,
      agenda: shown(
        isToday || kept.events.status === 'denied' ? kept.events : LOADING,
        ({ id, title, start, end, colour }): HomeEvent => ({
          key: this.#keyOf(`event ${id}`),
          ...{ title, start, end, colour },
        })
      ),
      tasks: shown(
        this.#host.source.tasks ? kept.tasks : ELSEWHERE,
        ({ id, name, due, board, workspace }): HomeTask => ({
          key: this.#keyOf(`task ${id}`),
          ...{ name, due, board: board.name, workspace: workspace.name },
          canTick:
            Boolean(this.#host.source.tasks?.tick) && !this.#ticking.has(id),
        })
      ),
      recent: shown(kept.chats, ({ id, title, at }): HomeChat => ({
        key: this.#keyOf(`chat ${id}`),
        ...{ title, at },
      })),
      unread:
        this.#host.unread()?.map(({ app, count }) => ({
          key: this.#keyOf(`unread ${app}`),
          ...{ app, count },
        })) ?? null,
    };
  }

  /** The sign-in is changing, so nothing may be shown of whoever it was. */
  unsure(): void {
    if (this.#isClosed) return;
    this.#isUnsure = true;
    this.#forget();
  }

  /** Null: nobody is signed in, or nobody can say who. */
  belongsTo(person: string | null): void {
    if (this.#isClosed) return;
    const isOther = person !== this.#person;
    this.#person = person;
    this.#isUnsure = false;
    // The workspace was one of theirs.
    if (isOther) this.#library = null;
    if (isOther) this.#forget();
    else void this.look();
  }

  /** The workspace that is open now. */
  opens(library: Library | null): void {
    if (this.#isClosed) return;
    const isOther = library?.id !== this.#library?.id;
    this.#library = library;
    if (!isOther) return;
    this.#session = randomUUID();
    this.#stop();
    this.#keys.clear();
    this.#host.changed(true);
    void this.look();
  }

  /** Somebody comes to Home, so the next round may renew the sign-in. */
  wanted(): void {
    this.#isWanted = true;
  }

  /** Asks the account again while Home is seen, unless that was only just done. */
  async look(): Promise<void> {
    const now = this.#now();
    if (!now || this.#round) return;
    if (!this.#host.isSeen() || !this.#host.mayAsk()) return;
    const { person, library, kept } = now;
    const mayRenew = this.#isWanted;
    this.#isWanted = false;
    const isRecent = this.#clock() - kept.askedAt < GAP_MS;
    if (isRecent && !(mayRenew && kept.isShort)) return;
    const stop = new AbortController();
    const round = { stop, mayRenew };
    this.#round = round;
    kept.askedAt = this.#clock();
    kept.isShort = false;
    let isStopped = false;
    // Once it may not ask, this round stays over, also if it may again.
    const isCurrent = () => {
      isStopped ||= stop.signal.aborted || !this.#host.mayAsk();
      return !isStopped;
    };
    const ask = { person, library, stop: stop.signal, mayRenew, isCurrent };
    const { source } = this.#host;
    const { tasks } = source;
    /** Publish each part as soon as it arrives and only while it belongs here. */
    const part = async <Row>(
      run: () => Promise<Part<Row>>,
      before: Part<Row>,
      keep: (next: Part<Row>) => void
    ): Promise<boolean> => {
      if (!isCurrent()) return false;
      let isMissing = false;
      const next = await run().catch((error) => {
        isMissing = true;
        return without(before, error);
      });
      if (!isCurrent()) return false;
      if (isMissing && !mayRenew) kept.isShort = true;
      keep(next);
      this.#host.changed();
      return true;
    };
    const known = <Row>({ rows, total }: Found<Row>): Part<Row> => {
      return { status: 'known', rows, total, isOld: false };
    };
    const day = dayOf(this.#clock());
    if (kept.day !== day) kept.events = LOADING;
    kept.day = day;
    const results = await Promise.all([
      part(
        async () => known(await source.events(ask)),
        kept.events,
        (next) => (kept.events = next)
      ),
      !tasks ||
        this.#clock() < kept.tasksRestTill ||
        part(
          async () => {
            const found = await tasks.list(ask).catch((error) => {
              if (!(error instanceof TooLarge)) throw error;
              // Asking again by itself would bring no less.
              if (isCurrent()) kept.tasksRestTill = Infinity;
              return null;
            });
            if (!found) return ELSEWHERE;
            if (found.isLarge && isCurrent())
              kept.tasksRestTill = this.#clock() + EVERY_MS;
            return known(found);
          },
          kept.tasks,
          (next) => (kept.tasks = next)
        ),
      part(
        async () => known(await source.chats(ask)),
        kept.chats,
        (next) => (kept.chats = next)
      ),
    ]);
    const isOn = results.every(Boolean);
    if (this.#round !== round) return;
    this.#round = null;
    // Somebody came while Home was asking by itself.
    if (isOn) return void (this.#isWanted && this.look());
    this.#isWanted ||= mayRenew;
    // This Mac was chosen on the way, so all is asked for on coming back.
    kept.askedAt = -Infinity;
    void this.look();
  }

  /** What this row leads to, or null if it is no longer there. */
  target(what: unknown, key: unknown): Target | null {
    const now = this.#now();
    if (!now || typeof key !== 'string') return null;
    const { library, kept } = now;
    if (what === 'event') {
      const event = this.#rowAt(kept.events, 'event', key);
      return event && { what, event, library };
    }
    if (what === 'task') {
      const task = this.#rowAt(kept.tasks, 'task', key);
      return task && { what, task };
    }
    // The website can't open one of them by its address.
    if (what === 'chat')
      return this.#rowAt(kept.chats, 'chat', key) && { what };
    if (what !== 'unread') return null;
    const row = this.#host
      .unread()
      ?.find(({ app }) => this.#keys.get(`unread ${app}`) === key);
    return row ? { what, app: row.app } : null;
  }

  see(see: unknown): Target | null {
    const library = this.#now()?.library;
    if (!library) return null;
    return see === 'calendar' || see === 'tasks' || see === 'mira'
      ? { what: 'see', see, library }
      : null;
  }

  /** Ticks off the task of this row. Done only once the account has said so. */
  async tick(key: unknown): Promise<Ticked> {
    const now = this.#now();
    const target = this.target('task', key);
    const run = this.#host.source.tasks?.tick;
    if (!now || target?.what !== 'task' || !run || !this.#host.mayAsk())
      return 'failed';
    const { task } = target;
    if (this.#ticking.has(task.id)) return 'failed';
    this.#ticking.add(task.id);
    this.#host.changed();
    const { person, library, kept } = now;
    const isStill = () => this.#now()?.kept === kept && this.#person === person;
    // It goes on if another workspace opens, but not for another person.
    const stop = new AbortController();
    const isCurrent = () => !stop.signal.aborted && this.#host.mayAsk();
    const stopped = () => {
      if (this.#person !== person || this.#isUnsure || isLocked()) stop.abort();
    };
    this.#onForget.add(stopped);
    let ticked: Ticked = 'unknown';
    try {
      const ask = {
        ...{ person, library, isCurrent },
        ...{ stop: stop.signal, mayRenew: true },
      };
      ticked = await run(task, ask);
    } catch {
      // It may have worked, so Home asks what became of it.
    } finally {
      this.#onForget.delete(stopped);
      this.#ticking.delete(task.id);
    }
    if (ticked === 'done' && kept.tasks.status === 'known') {
      const rows = kept.tasks.rows.filter(({ id }) => id !== task.id);
      const total = Math.max(rows.length, kept.tasks.total - 1);
      kept.tasks = { ...kept.tasks, rows, total };
    }
    if (ticked === 'done' || ticked === 'unknown') {
      // What is on its way now could still have the task in it.
      if (isStill()) this.#stop();
      kept.askedAt = -Infinity;
      kept.tasksRestTill = -Infinity;
      void this.look();
    }
    this.#host.changed();
    return ticked;
  }

  close(): void {
    this.#isClosed = true;
    this.#person = null;
    this.#forget();
    clearInterval(this.#timer);
    this.#stopLockNews();
  }

  /** The person, the workspace and what is known of it, or null. */
  #now(): { person: string; library: Library; kept: Kept } | null {
    const person = this.#person;
    const library = this.#library;
    if (!person || !library || this.#isUnsure || isLocked()) return null;
    const kept = this.#kept.get(library.id) ?? nothing();
    // The one that was open last stands last.
    this.#kept.delete(library.id);
    this.#kept.set(library.id, kept);
    const [oldest] = this.#kept.keys();
    if (this.#kept.size > MOST_KEPT && oldest) this.#kept.delete(oldest);
    return { person, library, kept };
  }

  /** The same row keeps its key, so a new answer never breaks a click. */
  #keyOf(row: string): string {
    const key = this.#keys.get(row) ?? randomUUID();
    this.#keys.set(row, key);
    return key;
  }

  #rowAt<Row extends { id: string }>(
    part: Part<Row>,
    what: string,
    key: string
  ): Row | null {
    if (part.status !== 'known') return null;
    return (
      part.rows.find(({ id }) => this.#keys.get(`${what} ${id}`) === key) ??
      null
    );
  }

  /** An answer that is still on its way no longer counts. */
  #stop(): void {
    // Whoever came for it still wants to see Home.
    this.#isWanted ||= this.#round?.mayRenew ?? false;
    this.#round?.stop.abort();
    this.#round = null;
  }

  /** Nothing of this person is left. */
  #forget(): void {
    this.#session = randomUUID();
    this.#stop();
    this.#kept.clear();
    this.#keys.clear();
    for (const run of [...this.#onForget]) run();
    this.#host.changed(true);
  }
}
