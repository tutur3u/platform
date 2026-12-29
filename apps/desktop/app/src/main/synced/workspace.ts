import { meta, setMeta } from '../this-mac/database.ts';
import type { StoreOptions } from '../this-mac/store.ts';
import type { Files, Folder, Folders } from './folders.ts';
import { Outbox, type Waiting } from './outbox.ts';
import {
  type Entry,
  type Fields,
  NoAccess,
  NoAnswer,
  type Part,
  type Remote,
} from './protocol.ts';
import { SyncedStore } from './store.ts';

/** So long may somebody read without the server's word. */
export const LONGEST_MS = 72 * 3_600_000;
/** macOS corrects its clock in small steps. */
const CLOCK_STEP_MS = 2 * 60_000;
/** Somebody may write all the time. Then the next turn reads again. */
const TRIES = 3;
/** Far above what a workspace has, but an end to a server gone wild. */
const MOST_PARTS = 2_000;

export type Problem = {
  id: string;
  is: 'conflict' | 'refused';
  why: string | null;
  kind: 'list' | 'task';
  part: string;
  name: string;
  mine: Fields;
  theirs: Fields | null;
};

export type WorkspaceOptions = Pick<StoreOptions, 'now' | 'names'> & {
  folders: Folders;
  remote: Remote;
  /** The person changed something, so it should go out soon. */
  wrote(): void;
  /** Something is new on the screens. */
  changed(): void;
};

/** One workspace of the account on this computer, and its way to the server. */
export class Workspace {
  readonly folder: Folder;
  readonly #options: WorkspaceOptions;
  #files: Files;
  #outbox: Outbox;
  #store: SyncedStore;
  /** Signing out. Nothing new may be written, and what is there is sent. */
  #isLeaving = false;
  #isClosed = false;
  /** Its files are closed for a moment, and opened anew. */
  #isAway = false;

  private constructor(folder: Folder, files: Files, options: WorkspaceOptions) {
    this.folder = folder;
    this.#options = options;
    this.#files = files;
    this.#outbox = new Outbox(files.outbox);
    this.#store = this.#show(files);
  }

  static async open(
    folder: Folder,
    options: WorkspaceOptions
  ): Promise<Workspace> {
    const files = await options.folders.open(folder);
    try {
      return new Workspace(folder, files, options);
    } catch (error) {
      files.cache.close();
      files.outbox.close();
      throw error;
    }
  }

  #show({ cache }: Files): SyncedStore {
    const { now, names, wrote } = this.#options;
    return new SyncedStore(
      cache,
      this.#outbox,
      { now, names },
      { mayWrite: () => !this.#isLeaving && this.store !== null, wrote }
    );
  }

  get #isOpen(): boolean {
    return !this.#isClosed && !this.#isAway;
  }

  get isClosed(): boolean {
    return this.#isClosed;
  }

  close(): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    if (this.#isAway) return;
    this.#store.db.close();
    this.#outbox.close();
  }

  /** Whether it was read as a whole, and found whole on the disk again. */
  get isReady(): boolean {
    return this.#isOpen && meta(this.#store.db, 'ready') === '1';
  }

  /** Null while nobody may see it. What waits stays where it is. */
  get store(): SyncedStore | null {
    return this.isReady && !this.#isLocked() ? this.#store : null;
  }

  #number(name: string): number {
    return Number(meta(this.#store.db, name)) || 0;
  }

  /**
   * The latest time ever seen counts, so to set the clock back wins no time.
   * Only the server's word opens it again.
   */
  #isLocked(): boolean {
    const now = this.#options.now().getTime();
    const seen = this.#number('seen_at');
    if (now > seen + CLOCK_STEP_MS) setMeta(this.#store.db, 'seen_at', now);
    return (
      meta(this.#store.db, 'locked') === '1' ||
      now < seen - CLOCK_STEP_MS ||
      Math.max(now, seen) - this.#number('confirmed_at') >= LONGEST_MS
    );
  }
  /** Not a clear no. It shuts until the server says yes. */
  lock(): void {
    if (this.#isOpen) setMeta(this.#store.db, 'locked', 1);
  }

  waiting(): Waiting[] {
    return this.#isOpen ? this.#outbox.all() : [];
  }
  /** Everything the person did here is on the server, by its own word. */
  isSent(): boolean {
    return this.#isOpen && this.#outbox.isEmpty();
  }

  /** What the person has to look at. Their own words stay readable. */
  problems(): Problem[] {
    return this.waiting().flatMap((one) => {
      if (one.state !== 'conflict' && one.state !== 'refused') return [];
      const { id, state, why, kind, part, after, theirs } = one;
      const name = [
        after.name,
        theirs?.name,
        this.#store.base(one.entry)?.value.name,
      ].find((text) => typeof text === 'string');
      const problem: Problem = {
        ...{ id, is: state, why, kind, part, theirs },
        name: String(name ?? ''),
        mine: after,
      };
      return [problem];
    });
  }

  choose(id: string, keep: 'mine' | 'theirs'): boolean {
    const one = this.#isOpen ? this.#outbox.choose(id, keep) : null;
    if (!one) return false;
    this.#store.db.transaction(() => {
      this.#store.db.pragma('defer_foreign_keys = 1');
      this.#store.draw(one.kind, one.entry);
    })();
    this.#options.wrote();
    return true;
  }

  /**
   * Sends what waits, then reads what is new. Throws if the server gave no
   * clear answer. Everything stays as it is then, and the next turn goes on.
   */
  async sync(time: number, revision?: number): Promise<void> {
    try {
      const sent = await this.#send();
      if (sent || !this.isReady || revision !== this.#store.revision)
        await this.#read();
      this.#confirm(time);
    } catch (error) {
      if (error instanceof NoAccess) return this.#lost();
      throw error;
    }
  }

  #alive(): void {
    if (this.#isClosed) throw new NoAnswer('It was closed meanwhile');
  }

  #confirm(time: number): void {
    const { db } = this.#store;
    db.transaction(() => {
      setMeta(db, 'confirmed_at', time);
      setMeta(db, 'seen_at', time);
      setMeta(db, 'locked', 0);
    })();
  }

  async #send(): Promise<boolean> {
    const { remote, changed } = this.#options;
    const { workspace } = this.folder;
    let any = false;
    for (;;) {
      this.#alive();
      const one = this.#outbox.next();
      if (!one) break;
      this.#outbox.sending(one);
      const { id, protocol, kind, entry, part, before, after } = one;
      const outcome = await remote.send(workspace, {
        ...{ id, protocol, kind, entry, part, before, after },
      });
      this.#alive();
      any = true;
      if (outcome.is === 'refused') {
        if (outcome.why === 'no-access') throw new NoAccess();
        this.#outbox.refused(one, outcome.why);
      } else {
        if (outcome.entry.id !== entry || outcome.entry.kind !== kind)
          throw new NoAnswer('An answer about something else');
        // The screens first. If the app stops here, it asks again, and the
        // server gives the same answer to the same ID.
        this.#store.take(outcome.entry);
        if (outcome.is === 'saved') this.#outbox.saved(one);
        else this.#outbox.conflict(one, outcome.entry);
        this.#store.take(outcome.entry);
      }
      changed();
    }
    const sent = this.#outbox.unconfirmed();
    if (sent.length > 0) {
      const known = new Set(await remote.receipts(workspace, sent));
      this.#alive();
      this.#outbox.confirmed(sent.filter((id) => known.has(id)));
    }
    return any;
  }

  /** All parts of one state, or none of them. */
  async #whole(): Promise<{ entries: Entry[]; revision: number }> {
    const { remote } = this.#options;
    const { account, workspace } = this.folder;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const entries = new Map<string, Entry>();
      let first: Part | null = null;
      let from: number | null = 0;
      for (let count = 0; from !== null && count < MOST_PARTS; count++) {
        const part: Part = await remote.read(workspace, from);
        this.#alive();
        if (part.account !== account || part.workspace !== workspace)
          throw new NoAnswer('An answer for somebody else');
        first ??= part;
        if (part.revision !== first.revision) break;
        for (const entry of part.entries) entries.set(entry.id, entry);
        from = part.next;
      }
      if (from === null && first && entries.size === first.total)
        return { entries: [...entries.values()], revision: first.revision };
    }
    throw new NoAnswer('It changed all the time');
  }

  async #read(): Promise<void> {
    const { entries, revision } = await this.#whole();
    this.#store.takeAll(entries, revision);
    if (!this.isReady) await this.#prove(entries.length);
    this.#options.changed();
  }

  /** Ready is what the disk says after it was closed, not what we meant. */
  async #prove(count: number): Promise<void> {
    await this.#again();
    if (this.#store.countBase() !== count)
      throw new NoAnswer('Not all of it is on the disk');
    setMeta(this.#store.db, 'ready', 1);
  }

  /**
   * The copy goes at once. What the person typed stays readable, and is never
   * sent again by itself, not even if the access comes back.
   */
  async #lost(): Promise<void> {
    // Refused first: if the app stops here, none of them is ever sent.
    for (const one of this.#outbox.all())
      this.#outbox.refused(one, 'no-access');
    await this.forget();
  }

  /** Closes both files, and opens what is on the disk then. */
  async #again(between = () => {}): Promise<void> {
    this.#isAway = true;
    this.#store.db.close();
    this.#outbox.close();
    try {
      between();
      this.#files = await this.#options.folders.open(this.folder);
      if (this.#isClosed) {
        this.#files.cache.close();
        this.#files.outbox.close();
        throw new NoAnswer('It was closed meanwhile');
      }
      this.#outbox = new Outbox(this.#files.outbox);
      this.#store = this.#show(this.#files);
    } catch (error) {
      this.#isClosed = true;
      throw error;
    }
    this.#isAway = false;
  }

  /** The copy of the server goes. What waits stays. */
  async forget(): Promise<void> {
    await this.#again(() =>
      this.#options.folders.dropCache(this.folder.folder)
    );
    this.#options.changed();
  }
  /** Nobody asked the server for too long. */
  get isOver(): boolean {
    const latest = Math.max(
      this.#options.now().getTime(),
      this.#number('seen_at')
    );
    return this.isReady && latest - this.#number('confirmed_at') >= LONGEST_MS;
  }

  /** From here on nothing new is written, until `stay` or the end. */
  leave(): void {
    this.#isLeaving = true;
  }
  stay(): void {
    this.#isLeaving = false;
  }
}
