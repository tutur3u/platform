import { type Cookie, type Session, session } from 'electron';
import { SESSION_PARTITION, START_URL } from './config.ts';
import { handOver } from './native-login/handover.ts';
import { gateFetch } from './offline/gate.ts';
import { type CopyKey, copyKeyIn } from './places/copy-key.ts';

/** What a request may use of the store of an account. */
export type AccountStore = {
  /** The same object for the same store, and nothing else. */
  readonly key: object;
  /** Who is signed in there, as the cookies of our website say it. */
  read(): Promise<Cookie[]>;
  readonly fetch: Session['fetch'];
  /** Aborted for good as soon as another store is the active one. */
  readonly left: AbortSignal;
};

/** Follows a sign-in: a cookie of it has changed, or all of it at once. */
export type Follower = {
  changed(cookie: Cookie): void;
  retry(): void;
};

/**
 * The only file that names the store of an account. Each account has a store of
 * its own, and one is active. Whoever asks the website takes the store once and
 * keeps it to the end: what was asked for one account never leaves with the
 * cookies of another.
 */
export class ActiveAccount {
  readonly #open: (partition: string) => Session;
  readonly #followers = new Set<Follower>();
  #partition: string;
  #web: Session | null = null;
  #leaving = new AbortController();
  #prepare: ((web: Session) => void) | null = null;
  /** Those that have the rules of the app. No page opens in another. */
  readonly #prepared = new Set<string>();

  constructor(partition: string, open: (partition: string) => Session) {
    this.#partition = partition;
    this.#open = open;
  }

  /** For a page of the website. The page keeps it for as long as it lives. */
  get partition(): string {
    return this.#partition;
  }

  /** Runs for each store before the first page in it. Call it once. */
  prepare(run: (web: Session) => void): void {
    this.#prepare = run;
    this.#web ??= this.#start();
    this.#ready();
  }

  /** The store that is active now. Keep it for one request, and no longer. */
  store(): AccountStore {
    const web = (this.#web ??= this.#start());
    const { signal: left } = this.#leaving;
    return {
      key: web,
      read: () => web.cookies.get({ url: START_URL }),
      fetch: (input, init) => gateFetch(web, input, init),
      left,
    };
  }

  /**
   * Takes over a sign-in that has ended well in a store of its own. Another
   * account in between stops it, and nobody who is signed in is replaced. Once
   * it has begun, the form may close: half a sign-in is of no use to anybody.
   */
  async takeSignIn(from: Session, stop: AbortSignal): Promise<boolean> {
    if (stop.aborted) return false;
    const web = (this.#web ??= this.#start());
    return handOver(from, web, this.#leaving.signal);
  }

  /** The key of what this account has read last. It goes with its sign-in. */
  copyKey(): CopyKey {
    return copyKeyIn((this.#web ??= this.#start()));
  }

  /** The cookies of whoever is active once they have been read. */
  async read(): Promise<Cookie[]> {
    for (;;) {
      const store = this.store();
      const cookies = await store.read();
      if (!store.left.aborted) return cookies;
    }
  }

  /** The result ends it. It hears only of the store that is active. */
  follow(follower: Follower): () => void {
    this.#web ??= this.#start();
    this.#followers.add(follower);
    return () => void this.#followers.delete(follower);
  }

  /** Another store. From here on nothing of the one before arrives. */
  use(partition: string): void {
    if (partition === this.#partition) return;
    this.#web?.cookies.removeListener('changed', this.#onCookie);
    this.#partition = partition;
    this.#web = this.#start();
    this.#ready();
    const before = this.#leaving;
    this.#leaving = new AbortController();
    before.abort(new Error('Another account is active'));
    for (const follower of [...this.#followers]) follower.retry();
  }

  /**
   * From here on the sign-in lives in memory and ends with the app. One that
   * is still on the disk goes.
   */
  async keepInMemory(): Promise<void> {
    const kept = this.#open(this.#partition);
    this.use(this.#partition.replace('persist:', ''));
    await kept.clearStorageData({ storages: ['cookies'] });
  }

  readonly #onCookie = (_event: unknown, cookie: Cookie): void => {
    for (const follower of [...this.#followers]) follower.changed(cookie);
  };

  #start(): Session {
    const web = this.#open(this.#partition);
    web.cookies.on('changed', this.#onCookie);
    return web;
  }

  #ready(): void {
    if (!this.#web || !this.#prepare || this.#prepared.has(this.#partition))
      return;
    this.#prepared.add(this.#partition);
    this.#prepare(this.#web);
  }
}

/** Opens nothing yet: Electron has no stores before it is ready. */
export const account = new ActiveAccount(SESSION_PARTITION, (partition) =>
  session.fromPartition(partition)
);
