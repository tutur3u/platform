import { createHash } from 'node:crypto';
import { meta, setMeta } from '../this-mac/database.ts';
import type { StoreOptions } from '../this-mac/store.ts';
import type { Files, Folder, Folders } from './folders.ts';
import { type Keep, Outbox, type Waiting } from './outbox.ts';
import {
  type Entry,
  type Fields,
  NoAccess,
  NoAnswer,
  type Part,
  type Remote,
  same,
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
  /** Another one as soon as anything in here is not the same. */
  version: string;
  is: 'conflict' | 'refused';
  why: string | null;
  kind: 'list' | 'task';
  part: string;
  name: string;
  mine: Fields;
  theirs: Fields | null;
  /** Under a deletion: what somebody else has changed in the entry since. */
  changed: string[];
};

const versioned = (problem: Omit<Problem, 'version'>): Problem => ({
  ...problem,
  version: createHash('sha256').update(JSON.stringify(problem)).digest('hex'),
});

export type WorkspaceOptions = Pick<StoreOptions, 'now' | 'names'> & {
  folders: Folders;
  remote: Remote;
  /** The person changed something, so it should go out soon. */
  wrote(): void;
  /** Something is new on the screens. */
  changed(): void;
  /**
   * What the pages have shown of a workspace. It has to last as long as they
   * do, also when the files are closed and opened again meanwhile.
   */
  seen?(folder: Folder): Map<string, Fields>;
};

/** One workspace of the account on this computer, and its way to the server. */
export class Workspace {
  readonly folder: Folder;
  readonly #options: WorkspaceOptions;
  #files: Files;
  #outbox: Outbox;
  #store: SyncedStore;
  readonly #seen: Map<string, Fields>;
  /** Signing out. Nothing new may be written, and what is there is sent. */
  #isLeaving = false;
  #isMarked = false;
  #isClosed = false;
  /** Its files are closed for a moment, and opened anew. */
  #isAway = false;

  private constructor(folder: Folder, files: Files, options: WorkspaceOptions) {
    this.folder = folder;
    this.#options = options;
    this.#files = files;
    this.#seen = options.seen?.(folder) ?? new Map();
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
      {
        mayWrite: () => !this.#isLeaving && this.store !== null,
        wrote,
        seen: this.#seen,
      }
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
    // First whether its files are open: the lock is read from one of them.
    if (!this.isReady || this.#isMarked || this.#isLocked()) return null;
    return this.#store;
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
    if (meta(this.#store.db, 'locked') === '1') return true;
    // Once it is over it stays over, also when the clock is corrected later.
    const isOver =
      Math.max(now, seen) - this.#number('confirmed_at') >= LONGEST_MS;
    if (isOver) this.lock();
    return isOver || now < seen - CLOCK_STEP_MS;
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

  /**
   * What the person has to look at. Their own words stay readable, and those
   * of others only while the workspace is open.
   */
  problems(): Problem[] {
    const isOpen = this.store !== null;
    const all = this.waiting();
    const wholes = new Set(
      all
        .filter(({ state, part }) => state === 'refused' && part === 'new')
        .map(({ entry }) => entry)
    );
    return all.flatMap((one) => {
      if (one.state !== 'conflict' && one.state !== 'refused') return [];
      const { id, state, why, kind, part, entry } = one;
      // What was typed after it goes with it, so all of it is shown as one.
      if (wholes.has(entry) && part !== 'new') return [];
      const parts = wholes.has(entry)
        ? all.filter((other) => other.entry === entry)
        : [one];
      const mine: Fields = Object.assign({}, ...parts.map((x) => x.after));
      const theirs = isOpen ? one.theirs : null;
      const name = [
        mine.name,
        theirs?.name,
        isOpen ? this.#store.base(entry)?.value.name : null,
      ].find((text) => typeof text === 'string');
      const isDeletion = theirs && one.before && part === 'trash';
      const changed = isDeletion
        ? Object.keys(theirs).filter(
            (field) => !same([field], theirs, one.before as Fields)
          )
        : [];
      const problem = {
        ...{ id, is: state, why, kind, part, theirs, mine, changed },
        name: String(name ?? ''),
      };
      return [versioned(problem)];
    });
  }

  /** What is in the trash over there, and has to come back for this change. */
  #back({ kind, entry, part, after, theirs }: Waiting): Entry[] {
    if (part === 'trash' && after.trash !== null) return [];
    const list = after.list ?? theirs?.list;
    const all = [
      kind === 'task' && list ? this.#store.base(String(list)) : null,
      part === 'trash' ? null : this.#store.base(entry),
    ];
    return all.filter(
      (one): one is Entry => one !== null && one.value.trash !== null
    );
  }

  /** `version`: of the problem as the person saw it. */
  choose(id: string, keep: Keep, version: string): boolean {
    // Something was typed or came in since then. Nobody has chosen about that.
    if (this.problems().find((one) => one.id === id)?.version !== version)
      return false;
    const asked = this.waiting().find((one) => one.id === id);
    // The access may have ended since the person saw two versions. Then "the
    // other one" is no word for throwing their own away.
    if (!asked || (asked.state === 'refused') !== (keep === 'discard'))
      return false;
    if (asked.state === 'conflict') {
      // Nobody can choose between two versions without seeing both.
      if (this.store === null) return false;
      // Nor delete tasks that they have not seen. The list comes back as it is
      // over there now, and can be deleted again.
      const { kind, part, after } = asked;
      const isList = kind === 'list' && part === 'trash' && after.trash;
      if (keep === 'mine' && isList) return false;
    }
    const back = this.#back(asked);
    const one = this.#outbox.choose(id, keep, back);
    if (!one) return false;
    this.#store.db.transaction(() => {
      this.#store.db.pragma('defer_foreign_keys = 1');
      for (const entry of back) this.#store.draw(entry.kind, entry.id);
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

  /**
   * The server did not name this workspace. Nothing is sent, and only its own
   * clear no counts.
   */
  async unlisted(): Promise<void> {
    try {
      await this.#options.remote.read(this.folder.workspace, 0);
    } catch (error) {
      if (error instanceof NoAccess) return this.#lost();
      throw error;
    }
    throw new NoAnswer('Not in the list, and not refused');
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
    await this.#confirmSent(null);
    return any;
  }

  /** `why`: what is not there may not be sent again. */
  async #confirmSent(why: 'no-access' | null): Promise<void> {
    const sent = this.#outbox.unconfirmed();
    // An answer got lost, and then the access. The server may have it after all.
    const asked = [...sent, ...this.#outbox.refusedWith('no-access')];
    if (asked.length === 0) return;
    const { remote } = this.#options;
    const known = new Set(await remote.receipts(this.folder.workspace, asked));
    this.#alive();
    this.#outbox.confirmed(asked.filter((id) => known.has(id)));
    const lost = sent.filter((id) => !known.has(id));
    this.#outbox.again(lost, why);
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
    this.#outbox.refuseAll('no-access');
    if (this.isReady || this.#store.countBase() > 0) await this.forget();
    // The account's own receipts say nothing about the workspace.
    await this.#confirmSent('no-access');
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
    if (!this.isReady) return false;
    const latest = Math.max(
      this.#options.now().getTime(),
      this.#number('seen_at')
    );
    return latest - this.#number('confirmed_at') >= LONGEST_MS;
  }

  /** Its deletion may be written down, so nothing new may go in there. */
  markedAs(is: boolean): void {
    this.#isMarked = is;
  }
  /** From here on nothing new is written, until `stay` or the end. */
  leave(): void {
    this.#isLeaving = true;
  }
  stay(): void {
    this.#isLeaving = false;
  }
}
