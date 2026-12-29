import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Account, type Left } from '../synced/account.ts';
import { Folders } from '../synced/folders.ts';
import type { Keep } from '../synced/outbox.ts';
import { type Sessions, syncedCalls, type SyncView } from '../synced/route.ts';
import type { createCalls } from '../this-mac/calls.ts';
import { isThere, makeFolder, remove, writeWhole } from '../this-mac/disk.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { StoreOptions } from '../this-mac/store.ts';
import type { Fields } from '../synced/protocol.ts';
import { testRemote, testSignIn, testSignOut } from './test-remote.ts';
import { isPerson, PEOPLE, type Person, PORT } from './test-server.ts';

const EVERY_MS = 4_000;
/** After the last letter that somebody typed. */
const SOON_MS = 300;
/** A page that is gone must not be waited for for ever. */
const WAIT_MS = 20_000;

type Session = {
  person: Person;
  token: string;
  account: string;
  at: string | null;
  isOffline: boolean;
};

export type SyncTrialOptions = Pick<StoreOptions, 'names'> & {
  /** Beside "This Mac", and never in it. */
  root: string;
  keychain: Keychain;
  now?: () => Date;
  port?: number;
  everyMs?: number;
};

/**
 * Tasks of a workspace in Tuturuuu (Dev), against the simulated server on this
 * Mac. The people and their tasks are invented, and no other app has this file.
 */
export class SyncTrial implements Sessions {
  readonly #options: SyncTrialOptions;
  readonly #folders: Folders;
  #session: Session | null = null;
  #account: Account | null = null;
  #news = 1;
  #told = '';
  readonly #waiting = new Set<() => void>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #soon: ReturnType<typeof setTimeout> | undefined;
  #isClosed = false;
  /** What the page has shown. The page outlives a sign-in that has ended. */
  readonly #seen = new Map<string, Map<string, Fields>>();
  /** One sign-in or sign-out at a time. */
  #turn: Promise<unknown> = Promise.resolve();
  #started: Promise<void> | null = null;

  constructor(options: SyncTrialOptions) {
    this.#options = options;
    this.#folders = new Folders(options.root, options.keychain);
  }

  /** For the Desk, in the place of the calls of this Mac alone. */
  readonly calls: typeof createCalls = (...given) => {
    void this.start();
    return syncedCalls(this)(...given);
  };

  start(): Promise<void> {
    this.#started ??= this.#next(async () => {
      const session = await this.#read();
      if (session) await this.#open(session);
      this.#timer = setInterval(
        () => void this.#sync(),
        this.#options.everyMs ?? EVERY_MS
      );
      this.#timer.unref();
      void this.#sync();
    });
    return this.#started;
  }

  get #path(): string {
    return join(this.#options.root, 'session');
  }

  async #read(): Promise<Session | null> {
    if (!isThere(this.#path)) return null;
    try {
      const { result } = await this.#options.keychain.decryptStringAsync(
        readFileSync(this.#path)
      );
      const session = JSON.parse(result) as Session;
      const { person, account } = session;
      return isPerson(person) && PEOPLE[person].id === account ? session : null;
    } catch {
      // What waits stays. The same person can sign in again.
      console.warn('[synced] The sign-in can’t be read');
      return null;
    }
  }
  async #keep(): Promise<void> {
    const session = this.#session;
    const sealed = await this.#options.keychain.encryptStringAsync(
      JSON.stringify(session)
    );
    if (this.#isClosed || !session || session !== this.#session) return;
    makeFolder(this.#options.root);
    writeWhole(this.#path, sealed);
  }

  async #open(session: Session): Promise<void> {
    const { names, port, now = () => new Date() } = this.#options;
    this.#account?.close();
    this.#session = session;
    const account = new Account({
      account: session.account,
      folders: this.#folders,
      remote: testRemote(
        session,
        () => session.isOffline || this.#session !== session,
        port
      ),
      ...{ now, names },
      changed: () => this.#changed(),
      soon: () => this.#sendSoon(),
      seen: ({ workspace }) => {
        const word = `${session.account} ${workspace}`;
        const seen = this.#seen.get(word) ?? new Map<string, Fields>();
        this.#seen.set(word, seen);
        return seen;
      },
    });
    this.#account = account;
    await account.start();
    if (this.#isClosed) account.close();
  }

  #sendSoon(): void {
    this.#changed();
    clearTimeout(this.#soon);
    this.#soon = setTimeout(() => void this.#sync(), SOON_MS);
    this.#soon.unref();
  }

  async #sync(): Promise<void> {
    if (this.#isClosed) return;
    await this.#account?.sync();
    if (this.#isClosed) return;
    // The strip only. What is new in the lists has been told already.
    if (this.#state() !== this.#told) this.#changed();
  }

  #state(): string {
    return JSON.stringify({ ...this.view(), news: 0, isSyncing: false });
  }
  #changed(): void {
    if (this.#isClosed) return;
    this.#news++;
    this.#told = this.#state();
    for (const tell of [...this.#waiting]) tell();
  }

  after(news: number): Promise<void> {
    if (news !== this.#news) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(done, WAIT_MS);
      timer.unref();
      this.#waiting.add(done);
    });
  }

  view(): SyncView {
    const all = this.#account?.workspaces() ?? [];
    const session = this.#session;
    const waiting = all.flatMap((one) => one.waiting());
    return {
      news: this.#news,
      person: session && PEOPLE[session.person].name,
      people: Object.entries(PEOPLE).map(([id, { name }]) => ({ id, name })),
      at: this.at,
      place: this.word(this.at),
      isUnreadable: this.#account?.isUnreadable ?? false,
      places: this.#account?.names() ?? [],
      connection: this.#account?.connection ?? 'offline',
      isSyncing: this.#account?.isSyncing ?? false,
      isOffline: session?.isOffline ?? false,
      waiting: waiting.filter(
        ({ state }) => state === 'waiting' || state === 'sending'
      ).length,
      problems: all.flatMap((one) => one.problems()),
    };
  }

  get at(): string | null {
    const at = this.#session?.at ?? null;
    const isKnown = this.#account?.names().some(({ id }) => id === at);
    return isKnown ? at : null;
  }
  word(place: string | null): string | null {
    return place && `${this.#session?.account} ${place}`;
  }
  goTo(place: string | null): void {
    if (!this.#session) return;
    this.#session.at = place;
    this.#changed();
    void this.#keep().catch(() => {});
  }

  stores(): ReturnType<Sessions['stores']> {
    return (this.#account?.workspaces() ?? []).flatMap((one) => {
      const { store } = one;
      return store ? [{ id: one.folder.workspace, store }] : [];
    });
  }

  async syncNow(): Promise<void> {
    await this.#sync();
    this.#changed();
  }

  choose(change: string, keep: Keep, version: string): boolean {
    const isDone = (this.#account?.workspaces() ?? []).some((one) =>
      one.choose(change, keep, version)
    );
    if (isDone) this.#changed();
    return isDone;
  }

  signIn(person: string): Promise<boolean> {
    return this.#next(async () => {
      const old = this.#session;
      if (!isPerson(person) || this.#isClosed) return false;
      // Somebody whose sign-in is over may only come back as themselves. For
      // anybody else, that person has to sign out first.
      const isOver = this.#account?.connection === 'sign-in';
      if (old && !(isOver && old.person === person)) return false;
      const { token, account } = await testSignIn(
        person,
        this.#options.port ?? PORT
      );
      // Before any file is opened: is it the person that was asked for?
      if (account !== PEOPLE[person].id || (old && old.account !== account)) {
        await testSignOut(token, this.#options.port).catch(() => {});
        return false;
      }
      const at = old?.at ?? null;
      await this.#open({ person, token, account, at, isOffline: false });
      await this.#keep();
      this.#changed();
      void this.#sync();
      return true;
    });
  }

  signOut(): Promise<Left> {
    return this.#next(async () => {
      const [session, account] = [this.#session, this.#account];
      if (!session || !account) return { is: 'done' };
      const left = await account.signOut(() => remove(this.#path));
      if (left.is === 'done') {
        this.#session = null;
        this.#account = null;
        this.#seen.clear();
        // It may have been written once more while the server was asked.
        remove(this.#path);
        await testSignOut(session.token, this.#options.port).catch(() => {});
      }
      this.#changed();
      return left;
    });
  }

  setOffline(is: boolean): void {
    if (!this.#session) return;
    this.#session.isOffline = is;
    this.#changed();
    void this.#keep().catch(() => {});
    void this.#sync();
  }

  close(): void {
    this.#isClosed = true;
    clearInterval(this.#timer);
    clearTimeout(this.#soon);
    this.#account?.close();
    for (const tell of [...this.#waiting]) tell();
  }

  #next<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(run);
    this.#turn = turn.catch(() => {});
    return turn;
  }
}
