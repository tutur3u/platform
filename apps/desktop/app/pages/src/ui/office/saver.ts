/** Why the app did not keep it. The names are the store's. */
export type Why =
  | 'not-allowed'
  | 'full'
  | 'disk-full'
  | 'keychain'
  | 'changed'
  | 'unknown'
  | 'failed';

export class NotKept extends Error {
  readonly why: Why;
  readonly field: string | undefined;
  constructor(why: Why, field?: string) {
    super(why);
    this.why = why;
    this.field = field;
  }
}

/** Whether the store may have done it all the same. The page also says `failed` when no answer came at all. */
const isLost = (error: unknown): boolean =>
  !(error instanceof NotKept) || ['unknown', 'failed'].includes(error.why);

/** A text that the store doesn't take. With the field `id` it is about the item instead. */
const isRefused = (error: unknown): boolean =>
  error instanceof NotKept &&
  error.why === 'not-allowed' &&
  error.field !== 'id';

export interface Draft<Content> {
  title: string;
  content: Content;
}

export interface SaverState<Content> {
  /** Missing until the first save. */
  id?: string;
  draft: Draft<Content>;
  saved: Draft<Content>;
  saving: boolean;
  failure?: NotKept;
}

/** What the store has now. */
export interface Stored<Content> {
  /** The number of this state. Each change in the store gives another one. */
  seen: number;
  /** Missing if this app can't open the content. */
  draft?: Draft<Content>;
}

export interface Keeper<Content> {
  /**
   * The same ID again adds nothing, and what the store has under it stays as it is. Gives the number that the item
   * had when it was added.
   */
  add(id: string, draft: Draft<Content>): Promise<number>;
  /** Refused as `changed` if the store no longer has the state `seen`. Gives the new number. */
  change(
    id: string,
    part: Partial<Draft<Content>>,
    seen: number
  ): Promise<number>;
  /** Null if the item is gone. */
  read(id: string): Promise<Stored<Content> | null>;
  /** Whether the store would keep both as the same. One of them may come from there. */
  alike(a: Draft<Content>, b: Draft<Content>): boolean;
  /** Whether a save would change nothing. */
  same(a: Content, b: Content): boolean;
  /** Nothing is written in it yet, so nothing needs to be kept. */
  isBlank(draft: Draft<Content>): boolean;
}

/** The pause after the last change, and the longest that a change waits while more follow. */
export const PAUSE = 1_000;
export const LONGEST_WAIT = 8_000;
export const TRY_AGAIN = 10_000;
/** How often one save looks again at an item that keeps changing. */
const LOOKS = 3;

/**
 * Keeps one open item saved. One write runs at a time, and it takes the newest state; what is changed meanwhile gets
 * the next one. Nothing counts as saved before the store has said so.
 */
export class Saver<Content> {
  readonly #keeper: Keeper<Content>;
  readonly #listeners = new Set<() => void>();
  #state: SaverState<Content>;
  #writing: Promise<boolean> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #isStopped = false;
  /** The ID that a new item gets. */
  #next: string = crypto.randomUUID();
  /** An `add` whose answer was lost. The item may be there, with exactly this in it. */
  #sent: Draft<Content> | undefined;
  /** The state of the store that `saved` stands for. */
  #seen: number;
  /** Changes whose answer was lost. The store may have one of them instead of `saved`. */
  #lost: Draft<Content>[] = [];
  /** When the oldest change that isn't saved was made. */
  #since: number | undefined;
  /** What still runs and will change the draft, such as a photo that comes in. */
  readonly #works = new Set<Promise<unknown>>();

  /** `item` is missing for a new one. */
  constructor(
    keeper: Keeper<Content>,
    draft: Draft<Content>,
    item?: { id: string; seen: number }
  ) {
    this.#keeper = keeper;
    this.#seen = item?.seen ?? 0;
    this.#state = { id: item?.id, draft, saved: draft, saving: false };
  }

  readonly get = (): SaverState<Content> => this.#state;
  readonly watch = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Something is only on the screen. A new item with nothing in it doesn't count. */
  isUnsaved(): boolean {
    const { id, draft } = this.#state;
    return (
      this.#isChanged() &&
      !(id === undefined && !this.#sent && this.#keeper.isBlank(draft))
    );
  }

  edit(part: Partial<Draft<Content>>): void {
    this.#put({ draft: { ...this.#state.draft, ...part } });
    if (!this.isUnsaved()) return this.#wait(undefined);
    this.#since ??= Date.now();
    this.#wait(
      Math.min(PAUSE, Math.max(0, this.#since + LONGEST_WAIT - Date.now()))
    );
  }

  /** `flush` waits for this, and then saves what came of it. */
  waitFor(work: Promise<unknown>): void {
    const end = () => {
      this.#works.delete(settled);
      this.#put({});
    };
    const settled = work.then(end, end);
    this.#works.add(settled);
    this.#put({});
  }
  /** Something still runs that will change the draft. */
  isWorking = (): boolean => this.#works.size > 0;

  /** Saves all there is, now. False if the store did not take it. */
  async flush(): Promise<boolean> {
    this.#wait(undefined);
    for (;;) {
      await Promise.all(this.#works);
      await this.#writing;
      if (this.#works.size > 0) continue;
      if (!this.isUnsaved()) return true;
      if (!(await this.#write())) return false;
    }
  }

  /** The item is gone from the store, or it was changed elsewhere. What is on the screen becomes a new one. */
  saveAsNew(): Promise<boolean> {
    this.#next = crypto.randomUUID();
    this.#sent = undefined;
    this.#lost = [];
    this.#put({ id: undefined, failure: undefined });
    return this.flush();
  }

  /** The ID under which the store may have an item whose first save got no answer. */
  get doubtful(): string | undefined {
    return this.#sent && this.#next;
  }

  /**
   * Never saves by itself again, also not after a save that still runs. For an item that is closed, after `flush` or
   * when its changes are given up.
   */
  stop(): void {
    this.#isStopped = true;
    this.#wait(undefined);
  }

  #isChanged(): boolean {
    const { id, draft, saved } = this.#state;
    // Without an ID, nothing of it was ever kept.
    return (
      id === undefined ||
      this.#lost.length > 0 ||
      draft.title !== saved.title ||
      !this.#keeper.same(draft.content, saved.content)
    );
  }

  #put(change: Partial<SaverState<Content>>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  #wait(pause: number | undefined): void {
    clearTimeout(this.#timer);
    this.#timer =
      pause === undefined || this.#isStopped
        ? undefined
        : setTimeout(() => {
            // Spent. If a save still runs, that one looks for later changes when it is done.
            this.#timer = undefined;
            void this.#write();
          }, pause);
  }

  #write(): Promise<boolean> {
    this.#writing ??= this.#once().finally(() => {
      this.#writing = undefined;
    });
    return this.#writing;
  }

  /**
   * Adds the item and gives back what the store has now. After a lost answer it sends the same text once more, because
   * the store would leave out a newer one. What was typed since then follows as a change.
   */
  async #add(draft: Draft<Content>): Promise<Draft<Content>> {
    const sent = this.#sent ?? draft;
    try {
      this.#seen = await this.#keeper.add(this.#next, sent);
    } catch (error) {
      if (isLost(error)) this.#sent = sent;
      else if (isRefused(error)) {
        // The store looks for the ID first, so a refused text shows that nothing is there. The newer text may be fine.
        this.#sent = undefined;
        if (sent !== draft) return this.#add(draft);
      }
      throw error;
    }
    this.#sent = undefined;
    return sent;
  }

  /** Brings the store from `saved` to `draft`, unless somebody else has changed the item. */
  async #change(id: string, draft: Draft<Content>): Promise<void> {
    for (let look = 1; ; look++) {
      const { saved } = this.#state;
      const isUnsure = this.#lost.length > 0;
      const part: Partial<Draft<Content>> = {};
      if (isUnsure || draft.title !== saved.title) part.title = draft.title;
      if (isUnsure || !this.#keeper.same(draft.content, saved.content))
        part.content = draft.content;
      if (!Object.keys(part).length) return;
      try {
        this.#seen = await this.#keeper.change(id, part, this.#seen);
        this.#lost = [];
        return;
      } catch (error) {
        if (isLost(error) && !this.#lost.includes(draft))
          this.#lost.push(draft);
        if (!(error instanceof NotKept) || error.why !== 'changed') throw error;
        if (look === LOOKS || !(await this.#catchUp(id, draft))) throw error;
      }
    }
  }

  /**
   * The store has another state than the last one seen here. That is no conflict if it holds a text of this page: a
   * change whose answer was lost, or the same words after something else about the item changed.
   */
  async #catchUp(id: string, draft: Draft<Content>): Promise<boolean> {
    const stored = await this.#keeper.read(id);
    if (!stored) throw new NotKept('not-allowed', 'id');
    const { seen, draft: theirs } = stored;
    const own =
      theirs &&
      [draft, this.#state.saved, ...this.#lost].find((one) =>
        this.#keeper.alike(one, theirs)
      );
    if (!own) return false;
    this.#seen = seen;
    this.#lost = [];
    this.#put({ saved: own });
    return true;
  }

  async #once(): Promise<boolean> {
    const { draft } = this.#state;
    let { id } = this.#state;
    this.#wait(undefined);
    this.#since = undefined;
    this.#put({ saving: true });
    try {
      if (id === undefined) {
        const saved = await this.#add(draft);
        id = this.#next;
        this.#put({ id, saved });
      }
      await this.#change(id, draft);
      this.#put({ id, saved: draft, saving: false, failure: undefined });
      if (this.isUnsaved() && this.#timer === undefined) this.#wait(PAUSE);
      return true;
    } catch (error) {
      const failure = error instanceof NotKept ? error : new NotKept('failed');
      this.#put({ saving: false, failure });
      // A full disk may have room again soon. A refused text and a refused key need the person first.
      if (['unknown', 'failed', 'full', 'disk-full'].includes(failure.why))
        this.#wait(TRY_AGAIN);
      return false;
    }
  }
}
