import { watchDraft } from '../../../../../src/page/draft';
import { same } from '../../components/formatted-text/kept';

/** What is saved of a note, as the app keeps it. */
export interface Written {
  title: string;
  content: string;
}
export interface Keeps {
  /**
   * Both answer with the note as it is kept now; the app may have cleaned a character away.
   * With an ID that was added before, the note there comes back as it is and nothing is added.
   */
  add: (id: string, fields: Written) => Promise<Written>;
  change: (id: string, fields: Partial<Written>) => Promise<Written>;
}
export interface SaverState {
  id?: string;
  waits: boolean;
  saving: boolean;
  failure?: unknown;
}

const PAUSE = 1_000;
/** Whoever writes without a pause is saved this often. */
const LONGEST = 10_000;
export const BLANK = '{"type":"doc","content":[]}';

/**
 * Saves one note by itself, shortly after the last key. Only one save runs at a time, and what is written
 * meanwhile is saved after it. A note is added with its first letter, so an empty one never is.
 */
export class Saver {
  #id?: string;
  #saved: Written = { title: '', content: BLANK };
  /** The same as the app has it. */
  #kept = this.#saved;
  #title = '';
  #read?: () => string;
  #waits = false;
  #since = 0;
  #timer?: ReturnType<typeof setTimeout>;
  #writing?: Promise<void>;
  #failure?: unknown;
  /** Was sent without an answer, so nobody knows whether it is kept. It is sent again, whatever stands there now. */
  #unsure = new Set<keyof Written>();
  /** A new note gets this one, however often it takes to add it. */
  #next: string = crypto.randomUUID();
  /** Nothing is saved while the page asks what to go back to. */
  #held = false;
  #discard = 0;
  /** Counts the notes, so that a late answer never lands in the next one. */
  #turn = 0;
  revision = 0;
  constructor(
    private readonly keeps: Keeps,
    private readonly tell: (state: SaverState) => void
  ) {}

  get state(): SaverState {
    return {
      id: this.#id,
      waits: this.#waits,
      saving: this.#writing !== undefined,
      failure: this.#failure,
    };
  }
  /** The note that is kept, or that may be kept because the answer got lost. */
  get mayBe(): string | undefined {
    return this.#id ?? (this.#unsure.size > 0 ? this.#next : undefined);
  }
  /** The ID of this note, also before it is added. */
  get own(): string {
    return this.#id ?? this.#next;
  }
  /** Whether this is what was saved last, whatever the order inside the JSON. */
  holds({ title, content }: Written) {
    if (title !== this.#kept.title) return false;
    return (
      content === this.#kept.content ||
      same(JSON.parse(content), JSON.parse(this.#kept.content))
    );
  }
  /** Only after `flush` said yes, or when the changes are not wanted. */
  open(note?: Written & { id: string }) {
    clearTimeout(this.#timer);
    this.#turn += 1;
    this.#discard++;
    this.#held = false;
    this.#id = note?.id;
    this.#saved = { title: note?.title ?? '', content: note?.content ?? BLANK };
    this.#kept = this.#saved;
    this.#title = this.#saved.title;
    this.#read = undefined;
    this.#waits = false;
    this.#failure = undefined;
    this.#unsure.clear();
    this.#next = crypto.randomUUID();
    this.tell(this.state);
  }
  write({ title, read }: { title?: string; read?: () => string }) {
    this.revision++;
    if (title !== undefined) this.#title = title;
    if (read) this.#read = read;
    if (!this.#waits) this.#since = Date.now();
    this.#waits = true;
    this.#failure = undefined;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(
      () => void this.flush(),
      Math.max(0, Math.min(PAUSE, this.#since + LONGEST - Date.now()))
    );
    this.tell(this.state);
  }
  /** A discard owns only its hold. Another discard or another sheet takes it away. */
  async discard<T>(read: () => Promise<T>, apply: (value: T) => void) {
    const operation = ++this.#discard;
    const current = watchDraft(
      () => this.#turn,
      () => this.revision
    );
    const mine = () => operation === this.#discard;
    try {
      await this.hold();
      if (!mine() || !current()) return;
      const value = await read();
      if (mine() && current()) apply(value);
    } catch (error) {
      if (mine() && current()) throw error;
    } finally {
      if (mine()) this.release();
    }
  }
  /** Before the changes are thrown away. Resolves when no save runs any more, and none begins until `open` or `release`. */
  async hold() {
    this.#held = true;
    clearTimeout(this.#timer);
    await this.#writing;
  }
  /** The changes stay after all. */
  release() {
    this.#held = false;
    if (this.#waits && this.#failure === undefined) void this.flush();
  }
  /** Saves all that waits. False when something could not be saved. What failed is only tried once more with `again`. */
  async flush(again = false): Promise<boolean> {
    clearTimeout(this.#timer);
    let mayTry = again;
    for (;;) {
      await this.#writing;
      // Somebody else who waited may have begun the next one. Whether that works is not known yet.
      if (this.#writing) continue;
      if (!this.#waits) return true;
      if (this.#held) return false;
      if (this.#failure !== undefined && !mayTry) return false;
      mayTry = false;
      this.#writing = this.#save().finally(() => {
        this.#writing = undefined;
        this.tell(this.state);
      });
    }
  }
  async #save() {
    const turn = this.#turn;
    this.#waits = false;
    try {
      const given: Written = {
        title: this.#title,
        content: this.#read?.() ?? this.#saved.content,
      };
      if (!this.#id) {
        const isBlank = !given.title.trim() && given.content === BLANK;
        if (!isBlank || this.#unsure.size > 0) await this.#add(given, turn);
      }
      if (this.#id) await this.#change(this.#id, given, turn);
      this.#failure = undefined;
    } catch (error) {
      if (turn !== this.#turn) return;
      this.#waits = true;
      this.#failure = error ?? new Error('not saved');
    }
  }
  #still(turn: number) {
    if (turn !== this.#turn) throw new Error('another note is open');
  }
  /** What the answer says is kept, not what was sent: an earlier try may have added an earlier text. */
  async #add(given: Written, turn: number) {
    this.tell({ ...this.state, saving: true });
    const id = this.#next;
    this.#unsure.add('title').add('content');
    const kept = await this.keeps.add(id, given);
    this.#still(turn);
    this.#kept = kept;
    this.#unsure.clear();
    this.#id = id;
    this.#saved = this.holds(given) ? given : this.#kept;
  }
  async #change(id: string, given: Written, turn: number) {
    const names = (['title', 'content'] as const).filter(
      (name) => given[name] !== this.#saved[name] || this.#unsure.has(name)
    );
    if (names.length === 0) return;
    this.tell({ ...this.state, saving: true });
    for (const name of names) this.#unsure.add(name);
    const kept = await this.keeps.change(
      id,
      Object.fromEntries(names.map((name) => [name, given[name]]))
    );
    this.#still(turn);
    this.#kept = kept;
    this.#unsure.clear();
    this.#saved = given;
  }
}
