import { randomUUID } from 'node:crypto';
import {
  HOME_MORE,
  type HomeChat,
  type HomeEvent,
  type HomeFound,
  type HomeMore,
  type HomeState,
  type HomeTask,
  type Ticked,
} from '../../shared/home.ts';
import { TooLarge } from '../account-web.ts';
import type { Library } from '../libraries/list.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { rank, readQuery } from '../this-mac/text-match.ts';
import {
  dayOf,
  ELSEWHERE,
  FAILED,
  isShortList,
  isSignInOver,
  type Kept,
  LOADING,
  nothing,
  openOf,
  type Part,
  rowsOf,
  shown,
  whyShort,
  without,
} from './kept.ts';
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
  /** Those of today and of the six days after it. */
  week(ask: For): Promise<Found<EventRow>>;
  finished(ask: For): Promise<Found<{ at: string }>>;
  chats(ask: For): Promise<Found<ChatRow>>;
  /** Null while only the website shows them. */
  tasks: {
    /** `isLarge`: the account had to send far more than Home needs. */
    list(ask: For): Promise<Found<TaskRow> & { isLarge: boolean }>;
    /** The website's full list. Without tasks due in more than a week. */
    all(ask: For): Promise<Found<TaskRow>>;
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
/** What only some widgets need changes slowly, and its answers are long. */
const MORE_MS = 10 * 60_000;
/** After this many workspaces, the one that was open longest ago goes. */
const MOST_KEPT = 8;
/** As on this Mac. */
const MOST_FOUND = 50;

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
  /** What the widgets on Home need beyond the rest. For this visit only. */
  #wants: readonly HomeMore[] = [];
  /** Somebody has typed in the search, and nothing was asked for it since. */
  #isSearching = false;
  #more: AbortController | null = null;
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
    const open = openOf(kept);
    const isPart = open?.isPart ?? false;
    const others = whyShort(kept);
    return {
      layoutSession: this.#session,
      person: this.#host.name(),
      workspace: library.name,
      ...(isPart && { isPart }),
      ...(isPart && this.#wants.includes('open') && others && { others }),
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
      ...(this.#wants.includes('finished') && {
        finished: shown(kept.finished, ({ at }) => ({ at })),
        ...(open && {
          dues: open.rows.flatMap(({ due }) => (due === null ? [] : [due])),
        }),
      }),
      ...(this.#wants.includes('week') && {
        // Only counted and drawn, so none of them can be opened.
        week: shown(
          isToday || kept.week.status === 'denied' ? kept.week : LOADING,
          ({ title, start, end, colour }): HomeEvent => ({
            ...{ key: null, title, start, end, colour },
          })
        ),
      }),
      unread:
        this.#host.unread()?.map(({ app, count }) => ({
          key: this.#keyOf(`unread ${app}`),
          ...{ app, count },
        })) ?? null,
    };
  }

  /** This Mac is chosen now. The account is asked anew on coming back. */
  forget(): void {
    if (!this.#isClosed) this.#forget();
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
    this.#wants = [];
    this.#isSearching = false;
    this.#keys.clear();
    this.#host.changed(true);
    void this.look();
  }

  /** Somebody comes to Home, so the next round may renew the sign-in. */
  wanted(): void {
    this.#isWanted = true;
  }

  /**
   * All that the widgets on Home need beyond the rest. What is no longer among
   * it is not asked for again.
   */
  want(what: readonly HomeMore[]): void {
    if (!this.#now() || this.#wants.join() === what.join()) return;
    this.#wants = [...what];
    this.#host.changed();
    void this.#lookMore();
  }

  /** Something needs it, and it may be asked for now. */
  #isDue(what: HomeMore, kept: Kept): boolean {
    if (this.#clock() < kept.moreFrom[what]) return false;
    if (what !== 'open') return this.#wants.includes(what);
    const isNeeded = this.#wants.includes(what) || this.#isSearching;
    return isNeeded && isShortList(kept);
  }

  /**
   * Asks for what only some widgets need, after the rest and never beside it.
   * The rest renews the sign-in where it may. This never does.
   */
  async #lookMore(): Promise<void> {
    const now = this.#now();
    if (!now || this.#round || this.#more) return;
    if (!this.#host.isSeen() || !this.#host.mayAsk()) return;
    const { person, library, kept } = now;
    const { source } = this.#host;
    const { tasks } = source;
    const stop = new AbortController();
    const isCurrent = () => !stop.signal.aborted && this.#host.mayAsk();
    const ask = {
      ...{ person, library, isCurrent },
      ...{ stop: stop.signal, mayRenew: false },
    };
    const part = async <Row>(
      what: HomeMore,
      run: () => Promise<Found<Row>>,
      before: () => Part<Row>,
      keep: (next: Part<Row>) => void
    ) => {
      if (!this.#isDue(what, kept)) return;
      kept.moreFrom[what] = this.#clock() + MORE_MS;
      const next = await run().then(
        ({ rows, total, rest = [] }): Part<Row> => ({
          ...{ status: 'known', rows, total, rest, isOld: false },
        }),
        (error) => {
          // Asking again by itself would bring no less.
          if (error instanceof TooLarge) {
            kept.moreFrom[what] = Infinity;
            return ELSEWHERE;
          }
          if (isCurrent()) {
            // The website itself says so, and not only Tasks.
            if (what === 'week' && isSignInOver(error))
              this.#ended(library, kept);
            kept.moreFrom[what] = this.#clock() + GAP_MS;
          }
          return without(before(), error);
        }
      );
      // Nobody has it now, so the next visit asks at once.
      if (!isCurrent()) return void (kept.moreFrom[what] = -Infinity);
      keep(next);
      this.#host.changed();
    };
    this.#more = stop;
    await Promise.all([
      part(
        'week',
        () => source.week(ask),
        () => kept.week,
        (next) => (kept.week = next)
      ),
      part(
        'finished',
        () => source.finished(ask),
        () => kept.finished,
        (next) => (kept.finished = next)
      ),
      !tasks ||
        part(
          'open',
          () => {
            this.#isSearching = false;
            return tasks.all(ask);
          },
          () => kept.open,
          (next) => (kept.open = next)
        ),
    ]);
    if (this.#more !== stop) return;
    this.#more = null;
    // Another widget may have come meanwhile.
    if (HOME_MORE.some((what) => this.#isDue(what, kept)))
      await this.#lookMore();
    // The search was answered from what is there. It asks again when it is used.
    else this.#isSearching = false;
  }

  /** A click on "Try again". What is missing is asked for now. */
  async again(): Promise<void> {
    const now = this.#now();
    if (!now || !this.#host.isSeen() || !this.#host.mayAsk()) return;
    const { kept } = now;
    // A round that is under way answers it, and may have to renew the sign-in.
    this.wanted();
    // It doesn't answer these, but asks for them as soon as it is over.
    for (const what of HOME_MORE) {
      const part = kept[what];
      const isOld = part.status === 'known' && part.isOld;
      if (part.status === 'failed') kept[what] = LOADING;
      if (part.status === 'failed' || isOld) kept.moreFrom[what] = -Infinity;
    }
    if (this.#round) return this.#host.changed();
    if (kept.events.status === 'failed') kept.events = LOADING;
    if (kept.chats.status === 'failed') kept.chats = LOADING;
    if (kept.tasks.status === 'failed') {
      kept.tasks = LOADING;
      kept.tasksRestTill = -Infinity;
    }
    kept.askedAt = -Infinity;
    this.#host.changed();
    await this.look();
  }

  /**
   * Looks through what the account has already sent, by the rules of this Mac.
   * Nothing that is typed goes anywhere. Null while something isn't there, so
   * that nobody takes that for "nothing found". Without the events, the page
   * says that they are missing. If the short list left out tasks, all of them
   * are asked for, and what was typed is not part of that question.
   */
  find(typed: string): HomeFound[] | null {
    const now = this.#now();
    if (!now) return null;
    const { kept, library } = now;
    const { events } = kept;
    if (typed.trim()) {
      this.#isSearching = true;
      void this.#lookMore();
    }
    const open = openOf(kept);
    const isToday = kept.day === dayOf(this.#clock());
    if (!open || !isToday || events.status === 'loading') return null;
    const query = readQuery(typed);
    const hits: { rank: number; row: HomeFound }[] = [];
    const add = (row: HomeFound) => {
      const found = rank(query, row.name);
      if (found !== undefined) hits.push({ rank: found, row });
    };
    for (const { id, name, due, board, workspace } of open.rows) {
      const place = workspace.id === library.id ? '' : workspace.name;
      const line = [place, board.name].filter(Boolean).join(' · ');
      const at = due === null ? null : Date.parse(due);
      add({ kind: 'task', id, name, line, list: null, completed: null, at });
    }
    if (events.status === 'known')
      for (const { id, title, start } of events.rows)
        add({
          kind: 'event',
          id,
          name: title,
          line: '',
          list: null,
          completed: null,
          at: Date.parse(start),
        });
    hits.sort((a, b) => a.rank - b.rank);
    // The page gets a key for each, as for every other row, and no id.
    return hits.slice(0, MOST_FOUND).map(({ row }) => ({
      ...row,
      id: this.#keyOf(`${row.kind} ${row.id}`),
    }));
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
    if (isRecent && !(mayRenew && kept.isShort)) return this.#lookMore();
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
      before: () => Part<Row>,
      keep: (next: Part<Row>) => void,
      /** False for Tasks, which has a sign-in check of its own. */
      isWebsite = true
    ): Promise<boolean> => {
      if (!isCurrent()) return false;
      let isMissing = false;
      const next = await run().catch((error) => {
        isMissing = true;
        if (isWebsite && isSignInOver(error) && isCurrent())
          this.#ended(library, kept);
        return without(before(), error);
      });
      if (!isCurrent()) return false;
      if (isMissing && !mayRenew) kept.isShort = true;
      keep(next);
      this.#host.changed();
      return true;
    };
    const known = <Row>({ rows, total, rest }: Found<Row>): Part<Row> => {
      const more = rest && { rest };
      return { status: 'known', rows, total, isOld: false, ...more };
    };
    const day = dayOf(this.#clock());
    if (kept.day !== day) {
      kept.events = LOADING;
      kept.week = LOADING;
      kept.moreFrom.week = -Infinity;
    }
    kept.day = day;
    const results = await Promise.all([
      part(
        async () => known(await source.events(ask)),
        () => kept.events,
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
          () => kept.tasks,
          (next) => (kept.tasks = next),
          false
        ),
      part(
        async () => known(await source.chats(ask)),
        () => kept.chats,
        (next) => (kept.chats = next)
      ),
    ]);
    const isOn = results.every(Boolean);
    if (this.#round !== round) return;
    this.#round = null;
    // Somebody came while Home was asking by itself.
    if (isOn) return this.#isWanted ? void this.look() : this.#lookMore();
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
      const task =
        this.#rowAt(kept.tasks, 'task', key) ??
        this.#rowAt(kept.open, 'task', key);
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
      const isLeft = ({ id }: TaskRow) => id !== task.id;
      const rows = kept.tasks.rows.filter(isLeft);
      const rest = kept.tasks.rest?.filter(isLeft) ?? [];
      const total = Math.max(rows.length, kept.tasks.total - 1);
      kept.tasks = { ...kept.tasks, rows, rest, total };
      if (kept.open.status === 'known')
        kept.open = {
          ...kept.open,
          rows: kept.open.rows.filter(isLeft),
          rest: kept.open.rest?.filter(isLeft) ?? [],
        };
    }
    if (ticked === 'done' || ticked === 'unknown') {
      // What is on its way now could still have the task in it.
      if (isStill()) this.#stop();
      kept.askedAt = -Infinity;
      kept.tasksRestTill = -Infinity;
      // One more finished task makes an answer that was too long no shorter.
      for (const what of ['finished', 'open'] as const)
        if (kept.moreFrom[what] !== Infinity) kept.moreFrom[what] = -Infinity;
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
      rowsOf(part).find(({ id }) => this.#keys.get(`${what} ${id}`) === key) ??
      null
    );
  }

  /** The website has ended the sign-in, so nothing that it brought stays. */
  #ended(library: Library, kept: Kept): void {
    const { askedAt, day } = kept;
    const from = this.#clock() + GAP_MS;
    const moreFrom = { week: from, finished: from, open: from };
    this.#kept.clear();
    this.#kept.set(
      library.id,
      Object.assign(kept, nothing(), { askedAt, day, moreFrom })
    );
    kept.events = kept.tasks = kept.chats = FAILED;
    kept.week = kept.finished = kept.open = FAILED;
  }

  /** An answer that is still on its way no longer counts. */
  #stop(): void {
    // Whoever came for it still wants to see Home.
    this.#isWanted ||= this.#round?.mayRenew ?? false;
    this.#round?.stop.abort();
    this.#round = null;
    this.#more?.abort();
    this.#more = null;
  }

  /** Nothing of this person is left. */
  #forget(): void {
    this.#session = randomUUID();
    this.#stop();
    this.#kept.clear();
    this.#wants = [];
    this.#isSearching = false;
    this.#keys.clear();
    for (const run of [...this.#onForget]) run();
    this.#host.changed(true);
  }
}
