import { createHash, randomUUID } from 'node:crypto';
import type {
  Act,
  Change,
  Closed,
  Fields,
  NotSaved,
  Page,
  Place,
  Previous,
  Read,
  Row,
  Saved,
  Snapshot,
  State,
} from '../../shared/places/contract.ts';
import {
  type AskRoute,
  checkApp,
  isPart,
  isUuid,
  type Loaded,
  NotValid,
  type PlaceApp,
  type PlaceKind,
} from './app.ts';
import { NotSent, NoWord, Said, type SignIn } from './ask.ts';
import type { askWebsite } from './ask.ts';
import { has, hasSeen, load, rowOf, withTheirOwn } from './entry.ts';
import { lockTurn } from '../lock/state.ts';
import { type LastRead, LastReads, remembers } from './last-reads.ts';
import type { OnlineOptions, Who, Workspace } from './online-options.ts';

export type { OnlineOptions, Who, Workspace };

/** A change waits for the one before it, but nobody types this far ahead. */
const MOST_WAITING = 10;
/** Whoever asks for news is answered after this long at the latest. */
const NEWS_MS = 20_000;
/** After a "too many", questions go one by one, with this long between them. */
const SLOW_STEP_MS = 1_000;
const SLOW_MS = 60_000;
const ACTS: readonly Act[] = ['add', 'change', 'remove', 'bringBack'];

const MAC: Place = { word: 'mac', is: 'mac', name: '' };

/** The account, the workspace or the page is another one by now. */
class Left extends Error {}
class Shut extends Error {
  readonly why: Closed;
  constructor(why: Closed) {
    super('This place is closed now');
    this.why = why;
  }
}
type At = { who: Who; workspace: string; isPersonal: boolean };
/** Asked before the sign-in is looked for, and told right before it goes. */
type Writes = { check(): void; sent(): void };

/** The same for the same person and place, and it tells nobody who that is. */
const wordOf = (person: string, workspace: string): string =>
  createHash('sha256').update(`${person} ${workspace}`).digest('hex');
const placeOf = ({ person }: Who, { id, name, word }: Workspace): Place => ({
  ...{ word: wordOf(person, id), is: 'workspace' as const, name },
  ...(word === 'personal' && { isPersonal: true as const }),
});

const isTooMany = ({ status, code }: Said): boolean =>
  status === 429 && !/CHALLENGE|ABUSE|BLOCKED/.test(code ?? '');
/** The website asks whether a person is there. To go on would make it worse. */
const isStop = ({ status, code }: Said): boolean =>
  status === 429 || /CHALLENGE|ABUSE|BLOCKED/.test(code ?? '');

/**
 * Every app in every workspace of the person who is signed in, straight from
 * the website. A previous answer is only for display during a fresh read.
 */
export class Online {
  readonly #last: LastReads;
  readonly #options: OnlineOptions;
  readonly #apps: ReadonlyMap<string, PlaceApp>;
  /** One change at a time in the whole app. */
  #turn: Promise<unknown> = Promise.resolve();
  #waiting = 0;
  /** Each lost answer ends what waited behind it. */
  #lost = 0;
  /** Whom the website has told to stop. */
  readonly #stopped = new Set<string>();
  /** Where the website has said that this person may not change anything. */
  readonly #noRight = new Set<string>();
  #news = 1;
  #slowUntil = 0;
  #slow: Promise<void> = Promise.resolve();
  /** Questions that are on their way now, for a route that is shared. */
  readonly #shared = new Map<
    string,
    { left: AbortSignal; answer: ReturnType<typeof askWebsite> }
  >();
  readonly #listeners = new Set<() => void>();

  constructor(options: OnlineOptions) {
    this.#options = options;
    this.#last = new LastReads((...news) => options.kept?.(...news));
    for (const app of options.apps) checkApp(app);
    this.#apps = new Map(options.apps.map((one) => [one.app, one]));
    if (this.#apps.size !== options.apps.length)
      throw new Error('Two apps with one name');
  }

  /** The sign-in, the connection or an entry is another one now. */
  changed(): void {
    const person = this.#options.who()?.person;
    this.#last.forget((one) => one.person !== person);
    this.#news++;
    for (const tell of [...this.#listeners]) tell();
  }
  forgetReads(): void {
    this.#last.forget();
  }
  /** For the copy that outlives a restart. */
  copied(person: string): LastRead[] {
    return this.#last.copied(person);
  }
  fill(
    { person, left }: Pick<Who, 'person' | 'left'>,
    reads: readonly LastRead[]
  ): void {
    this.#last.fill(person, left, reads);
  }
  clearReads(person: string): void {
    this.#last.clear(person);
  }
  /** Only what belongs to one of these workspaces stays. */
  keepOnly(person: string, workspaces: readonly Workspace[]): void {
    const words = new Set(workspaces.map(({ id }) => wordOf(person, id)));
    this.#last.forget((one) => one.person === person && !words.has(one.word));
  }

  async before(
    name: string,
    word: unknown,
    question: Previous
  ): Promise<Snapshot | null> {
    this.#app(name);
    if (typeof word !== 'string' || !remembers(name, question)) return null;
    const turn = lockTurn();
    const who = this.#options.who();
    await this.#options.settled?.();
    if (who) await this.#options.restored?.(who);
    if (
      !who ||
      who.left.aborted ||
      turn !== lockTurn() ||
      who.person !== this.#options.who()?.person
    )
      return null;
    const { person } = who;
    const known = this.#options.known?.(person);
    if (known && !known.some(({ id }) => wordOf(person, id) === word))
      return null;
    return this.#last.before({ app: name, word, person }, question);
  }

  #remember<T extends Row | Page>(
    app: string,
    word: unknown,
    question: Previous,
    run: () => Promise<Read<T>>
  ): Promise<Read<T>> {
    const who = this.#options.who();
    if (!who || typeof word !== 'string') return run();
    // Fleet reads share the lock and refusal checks but never keep an answer.
    const fleet =
      app === 'tasks' &&
      'list' in question &&
      ['fleetTask', 'fleetActivity'].includes(question.list);
    if (!fleet && !remembers(app, question)) return run();
    const scope = { app, word, person: who.person };
    return this.#last.read(scope, who.left, question, run);
  }
  /** Resolves with the number of the latest news, or the same after a while. */
  after(news: unknown, gone?: AbortSignal): Promise<number> {
    if (news !== this.#news || gone?.aborted)
      return Promise.resolve(this.#news);
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#listeners.delete(done);
        gone?.removeEventListener('abort', done);
        resolve(this.#news);
      };
      const timer = setTimeout(done, NEWS_MS);
      timer.unref();
      this.#listeners.add(done);
      gone?.addEventListener('abort', done);
    });
  }

  /** When no change is on its way any more. A sign-out waits for this. */
  ended(): Promise<void> {
    return this.#turn.then(() => {});
  }

  tryAgain(): void {
    this.#options.again?.();
    this.#stopped.clear();
    this.#noRight.clear();
    this.changed();
  }

  #app(name: string): PlaceApp {
    const app = this.#apps.get(name);
    if (!app) throw new Error('No such app');
    return app;
  }
  #kind(app: string, name: unknown): PlaceKind {
    const { kinds } = this.#app(app);
    const kind = typeof name === 'string' && Object.hasOwn(kinds, name);
    if (!kind) throw new NotValid('kind');
    return kinds[name] as PlaceKind;
  }

  /** Whoever is here now, if anything may be asked for them. */
  async #who(): Promise<Who> {
    await this.#options.settled?.();
    if (this.#options.isOffline()) throw new Shut('offline');
    const who = this.#options.who();
    if (!who || who.left.aborted) throw new Shut('sign-in');
    if (this.#stopped.has(who.person)) throw new Shut('stopped');
    return who;
  }
  async #workspaces(who: Who) {
    const all = await this.#asked(who, () => this.#options.workspaces(who));
    await this.#stays(who);
    return all.filter(({ id }) => isUuid(id));
  }
  /** Not once the sign-in is certain again, if it is somebody else's by then. */
  async #stays(who: Who): Promise<void> {
    await this.#options.settled?.();
    this.#still(who);
  }
  #still(who: Who): void {
    if (who.left.aborted || this.#options.who()?.person !== who.person)
      throw new Left();
  }

  async places(): Promise<Read<Place[]>> {
    return this.#reading(async () => {
      const who = await this.#who();
      const all = await this.#workspaces(who);
      return all.map((one) => placeOf(who, one));
    });
  }

  /** The place that the window has chosen. A page never chooses it itself. */
  async here(): Promise<Read<Place>> {
    return this.#reading(async () => {
      const chosen = this.#options.here();
      if (chosen === null) return MAC;
      const who = await this.#who();
      const all = await this.#workspaces(who);
      const found = all.find((one) => [one.id, one.word].includes(chosen));
      if (!found) throw new Shut('no-access');
      return placeOf(who, found);
    });
  }

  /** Only a workspace of this person, by their own list. Nothing was asked. */
  async #at(word: unknown): Promise<At> {
    const who = await this.#who();
    const all = await this.#workspaces(who);
    const found = all.find(({ id }) => wordOf(who.person, id) === word);
    if (!found) throw new Shut('no-access');
    return { who, workspace: found.id, isPersonal: found.word === 'personal' };
  }

  async state(name: string, word: unknown): Promise<State> {
    const app = this.#app(name);
    const at = await this.#reading(() => this.#at(word));
    if (at.is === 'gone') return { is: 'closed', why: 'no-access' };
    if (at.is === 'closed') return at;
    const { who } = at.value;
    if (!this.#options.maySave(name, who.person))
      return { is: 'read-only', why: 'not-yet' };
    if (this.#noRight.has(`${name} ${word}`))
      return { is: 'read-only', why: 'no-right' };
    const may = Object.entries(app.kinds).map(([kind, own]) => [
      kind,
      ACTS.filter((act) => own[act]),
    ]);
    if (Object.values(app.kinds).every((own) => ACTS.every((act) => !own[act])))
      return { is: 'read-only', why: 'not-yet' };
    return { is: 'ready', may: Object.fromEntries(may) };
  }

  /** Asks for one app in one workspace, and only by the routes of its list. */
  #ask(
    app: PlaceApp,
    { who, workspace, isPersonal }: At,
    writes: Writes
  ): AskRoute {
    const { send, isOffline } = this.#options;
    const run = async (
      name: string,
      given: Fields = {},
      body?: Record<string, unknown>,
      isRead = false
    ) => {
      const route = Object.hasOwn(app.routes, name) && app.routes[name];
      if (!route) throw new Error('Not a route of this app');
      const isWrite = route.method !== 'GET';
      if (isWrite && isRead) throw new Error('This route writes');
      if (isWrite) writes.check();
      const began = performance.now();
      const signIn = await this.#signIn(who);
      if (!signIn) throw new NotSent('sign-in');
      // Another account may have come, or the mode, while it was looked for.
      await this.#stays(who);
      if (isOffline()) throw new NotSent('offline');
      if (isWrite) writes.sent();
      const asked = performance.now();
      const ask = () => send(signIn, route, workspace, given, body, who.left);
      const again = async () => {
        await this.#slowly(who);
        if (isOffline()) throw new NotSent('offline');
        return ask();
      };
      const request = async () => {
        if (isWrite) return ask();
        if (Date.now() < this.#slowUntil) return again();
        try {
          return await ask();
        } catch (error) {
          if (!(error instanceof Said) || !isTooMany(error)) throw error;
          // Once more, after a while. A second no stops everything.
          this.#slowUntil = Date.now() + SLOW_MS;
          return again();
        }
      };
      // The owner endpoint may require a different client even with a valid
      // account. Its 401 refuses Activity alone. Sign-in checks stay separate.
      const scope =
        app.app === 'tasks' && name === 'fleetActivity'
          ? 'activity'
          : 'account';
      const answer = await this.#asked(who, request, scope);
      this.#options.timed?.(
        `${app.app}.${name}`,
        asked - began,
        performance.now() - asked
      );
      // Nobody gets an answer that was meant for the one before.
      if (!isWrite) await this.#stays(who);
      return answer;
    };
    const get: typeof run = (name, given, body, isRead) => {
      const isShared =
        writes === onlyRead &&
        Object.hasOwn(app.routes, name) &&
        app.routes[name]?.isShared === true;
      if (!isShared) return run(name, given, body, isRead);
      // After any news, whoever asks gets an answer of their own.
      const key = JSON.stringify([
        ...[who.person, workspace, app.app, name, given ?? {}, this.#news],
      ]);
      const other = this.#shared.get(key);
      if (other && other.left === who.left) return other.answer;
      const answer = run(name, given, body, isRead);
      const mine = { left: who.left, answer };
      this.#shared.set(key, mine);
      const end = () => {
        if (this.#shared.get(key) === mine) this.#shared.delete(key);
      };
      answer.then(end, end);
      return answer;
    };
    const ask = async (...asked: Parameters<AskRoute>) =>
      (await get(...asked)).value;
    const dated = (name: string, given?: Fields) =>
      get(name, given, undefined, true);
    return Object.assign(ask, {
      workspace,
      isPersonal,
      person: who.person,
      dated,
    });
  }
  /** One after another, and never at once. */
  async #slowly(who: Who): Promise<void> {
    const turn = this.#slow.then(
      () => new Promise<void>((go) => void setTimeout(go, SLOW_STEP_MS))
    );
    this.#slow = turn;
    await turn;
    await this.#stays(who);
    // The one before it may have got the second no meanwhile.
    if (this.#stopped.has(who.person)) throw new NotSent('stopped');
  }
  /** It may ask the website too, and a "stop" counts there as well. */
  async #signIn(who: Who): Promise<SignIn | null> {
    try {
      return await this.#asked(who, () => who.signIn());
    } catch (error) {
      // A no to that is no answer about the entry.
      if (error instanceof Said) return null;
      throw error;
    }
  }
  async #asked<T>(
    { person }: Who,
    run: () => Promise<T>,
    scope: 'account' | 'activity' = 'account'
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (scope === 'account' && error instanceof Said && error.status === 401)
        this.#options.refused?.(person);
      if (error instanceof Said && isStop(error)) {
        this.#stopped.add(person);
        this.changed();
        throw new NotSent('stopped');
      }
      throw error;
    }
  }

  async #reading<T>(run: () => Promise<T | null>): Promise<Read<T>> {
    try {
      const value = await run();
      return value === null ? { is: 'gone' } : { is: 'here', value };
    } catch (error) {
      return { is: 'closed', why: whyShut(error) };
    }
  }

  async list(
    name: string,
    word: unknown,
    which: unknown,
    given: Fields
  ): Promise<Read<Page>> {
    const app = this.#app(name);
    const { lists } = app;
    const isKnown = typeof which === 'string' && Object.hasOwn(lists, which);
    const list = isKnown ? lists[which] : undefined;
    if (!list || typeof which !== 'string') throw new NotValid('list');
    const names = Object.keys(list.given).sort().join();
    if (Object.keys(given).sort().join() !== names) throw new NotValid('given');
    for (const [field, part] of Object.entries(list.given)) {
      const value = given[field] ?? null;
      if (value !== null && !isPart(part, value)) throw new NotValid(field);
    }
    return this.#remember<Page>(name, word, { list: which, given }, () =>
      this.#reading(async () => {
        const at = await this.#at(word);
        const ask = this.#ask(app, at, onlyRead);
        const { rows, next } = await list.run(ask, given);
        await this.#stays(at.who);
        return { rows: rows.map((row) => rowOf(row.kind, row)), next };
      })
    );
  }

  async read(name: string, word: unknown, kind: string, id: unknown) {
    const own = this.#kind(name, kind);
    if (!isUuid(id)) throw new NotValid('id');
    return this.#remember<Row>(name, word, { kind, id }, () =>
      this.#reading<Row>(async () => {
        const at = await this.#at(word);
        const now = await load(
          own,
          this.#ask(this.#app(name), at, onlyRead),
          id
        );
        await this.#stays(at.who);
        return now && rowOf(kind, now);
      })
    );
  }

  /** `isCurrent`: the page that asks is still there and may still ask. */
  save(
    name: string,
    word: unknown,
    change: Change,
    isCurrent: () => boolean
  ): Promise<Saved> {
    const app = this.#app(name);
    const kind = this.#kind(name, change.kind);
    if (this.#waiting >= MOST_WAITING)
      return Promise.resolve({ is: 'not-saved', why: 'busy' });
    const lost = this.#lost;
    this.#waiting++;
    const turn = this.#turn.then(async (): Promise<Saved> => {
      try {
        // It may rest on the one before, and nobody knows what that one did.
        if (lost !== this.#lost) return { is: 'not-saved', why: 'busy' };
        if (!isCurrent()) return { is: 'not-saved', why: 'failed' };
        const answer = await this.#save(app, kind, word, change, isCurrent);
        if (
          typeof word === 'string' &&
          (answer.is !== 'not-saved' ||
            answer.why === 'no-access' ||
            answer.why === 'gone' ||
            answer.why === 'sign-in')
        )
          this.#last.invalidate({ app: name, word });
        return answer;
      } finally {
        this.#waiting--;
      }
    });
    this.#turn = turn.catch(() => {});
    return turn;
  }

  async #save(
    app: PlaceApp,
    kind: PlaceKind,
    word: unknown,
    change: Change,
    isCurrent: () => boolean
  ): Promise<Saved> {
    /** Whether the one request that writes has been let go. */
    let isSent = false;
    let at: At | null = null;
    try {
      const run = kind[change.do];
      if (!run) return { is: 'not-saved', why: 'not-valid', field: 'do' };
      at = await this.#at(word);
      const { person } = at.who;
      if (!this.#options.maySave(app.app, person))
        return { is: 'not-saved', why: 'no-right' };
      const ask = this.#ask(app, at, {
        check() {
          if (isSent) throw new Error('One change is one request that writes');
          if (!isCurrent()) throw new Left();
        },
        sent() {
          if (isSent || !isCurrent()) throw new Left();
          isSent = true;
        },
      });
      const saved = await this.#act(kind, ask, change, () => isSent);
      if (saved.is !== 'not-saved') this.changed();
      // It is done, but it is no business of whoever is here now.
      if (at.who.left.aborted) return { is: 'unknown', now: null };
      return saved;
    } catch (error) {
      if (error instanceof NotValid)
        return { is: 'not-saved', why: 'not-valid', field: error.field };
      if (error instanceof Said) {
        const why = whyNot(kind, error);
        if (why === 'no-right' && at) this.#noRight.add(`${app.app} ${word}`);
        if (why === 'changed') return { is: 'changed', now: null };
        return { is: 'not-saved', why };
      }
      // Before anything was sent, no answer means that nothing was saved.
      if (error instanceof NoWord) return { is: 'not-saved', why: 'offline' };
      if (error instanceof NotSent) return { is: 'not-saved', why: error.why };
      if (error instanceof Shut) {
        const { why } = error;
        const isClosed = why === 'damaged' || why === 'too-new';
        return { is: 'not-saved', why: isClosed ? 'failed' : why };
      }
      if (isSent) return { is: 'unknown', now: null };
      return { is: 'not-saved', why: 'failed' };
    }
  }

  /** Looks, compares, writes once, and looks again. */
  async #act(
    kind: PlaceKind,
    ask: AskRoute,
    change: Change,
    isSent: () => boolean
  ): Promise<Saved> {
    const name = change.kind;
    const shown = (now: Loaded | null) => now && rowOf(name, now);
    /** Undefined: it can't be read now. */
    const look = async (id: string): Promise<Loaded | null | undefined> => {
      try {
        const now = await load(kind, ask, id);
        shown(now);
        return now;
      } catch {
        return undefined;
      }
    };
    const later = async (id: string) => shown((await look(id)) ?? null);
    if (change.do === 'add') {
      kind.check?.(change.fields, 'add');
      const request = randomUUID();
      let id: string | null;
      try {
        id = (await kind.add?.(ask, change.fields, request)) ?? null;
      } catch (error) {
        if (!isLost(error, isSent())) throw error;
        this.#lost++;
        try {
          id = (await kind.added?.(ask, request)) ?? null;
        } catch {
          id = null;
        }
        if (id === null) return { is: 'unknown', now: null };
      }
      if (!isUuid(id)) return { is: 'saved', row: null };
      return { is: 'saved', row: await later(id) };
    }
    if (!isUuid(change.id)) throw new NotValid('id');
    const now = await load(kind, ask, change.id);
    if (!now) return { is: 'not-saved', why: 'gone' };
    if (change.do === 'change') {
      const { fields } = change;
      const locked = now.locked ?? {};
      const names = Object.keys(fields);
      if (names.length === 0) throw new NotValid('fields');
      for (const field of names)
        if (!Object.hasOwn(now.fields, field) || Object.hasOwn(locked, field))
          throw new NotValid(field);
      kind.check?.(fields, 'change');
      if (now.inTrash) return { is: 'changed', now: shown(now) };
      if (now.cannot?.change) throw new NotValid('do');
      // It is like that already, whoever did it.
      if (has(now, fields)) return { is: 'saved', row: shown(now) };
    }
    const isBack = change.do === 'bringBack';
    if (change.do !== 'change' && (now.inTrash ?? false) !== isBack)
      return { is: 'saved', row: shown(now) };
    if (now.cannot?.[change.do]) throw new NotValid('do');
    if (change.do === 'change' || change.do === 'remove') {
      const names =
        change.do === 'change'
          ? withTheirOwn(kind, Object.keys(change.fields))
          : Object.keys(now.fields);
      if (!hasSeen(change.seen, now, names))
        return { is: 'changed', now: shown(now) };
    }
    const isThere = (after: Loaded | null): boolean => {
      if (change.do === 'change')
        return after !== null && has(after, change.fields);
      if (change.do === 'remove') return after === null || !!after.inTrash;
      return after !== null && !after.inTrash;
    };
    try {
      if (change.do === 'change') await kind.change?.(ask, now, change.fields);
      else if (change.do === 'remove') await kind.remove?.(ask, now);
      else await kind.bringBack?.(ask, now);
    } catch (error) {
      if (error instanceof Said && whyNot(kind, error) === 'changed')
        return { is: 'changed', now: await later(change.id) };
      if (!isLost(error, isSent())) throw error;
      this.#lost++;
      const after = await look(change.id);
      return after !== undefined && isThere(after)
        ? { is: 'saved', row: shown(after) }
        : { is: 'unknown', now: shown(after ?? null) };
    }
    return { is: 'saved', row: await later(change.id) };
  }
}

const no = (): never => {
  throw new Error('To look at something never writes');
};
const onlyRead: Writes = { check: no, sent: no };
const isLost = (error: unknown, isSent: boolean): boolean =>
  isSent && !(error instanceof Said) && !(error instanceof NotSent);

function whyNot(kind: PlaceKind, said: Said): NotSaved | 'changed' {
  const { status, code } = said;
  const own = kind.means?.(status, code);
  if (own) return own;
  if (status === 401) return 'sign-in';
  if (status === 403) return 'no-right';
  if (status === 404 || status === 410) return 'gone';
  if (status === 409 || status === 412) return 'changed';
  if (status === 413) return 'full';
  if (status === 400 || status === 422) return 'not-valid';
  return 'failed';
}

function whyShut(error: unknown): Closed {
  if (error instanceof Shut) return error.why;
  if (error instanceof NotSent) return error.why;
  if (error instanceof NoWord) return 'offline';
  if (error instanceof Said && error.status === 401) return 'sign-in';
  if (error instanceof Said && [403, 404].includes(error.status))
    return 'no-access';
  return 'failed';
}
