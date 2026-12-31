import type { TaskFields } from './calls';

export type Name = keyof TaskFields;
export interface SaverState {
  waits: boolean;
  saving: boolean;
  failure?: unknown;
}

const PAUSE = 1_000;
/** Whoever writes without a pause is saved this often. */
const LONGEST = 10_000;
/** What the store takes. Nothing is cut off: a longer text waits on the page. */
export const ROOM = { name: 1_024, description: 100_000 } as const;
export const tooMuch = (name: keyof typeof ROOM, text: string) =>
  Math.max(0, text.length - ROOM[name]);

/**
 * Saves one open task by itself, shortly after the last key. Only one save runs
 * at a time, and only what was changed is sent, so that an edit of another
 * field elsewhere stays.
 */
export class TaskSaver {
  #kept: TaskFields;
  #now: TaskFields;
  /** Sent without an answer. Nobody knows whether it is kept, so it is sent again, whatever stands there now. */
  readonly #unsure = new Set<Name>();
  #timer?: ReturnType<typeof setTimeout>;
  #since: number | null = null;
  #writing?: Promise<void>;
  #failure?: unknown;
  #isStopped = false;
  /** Goes up with every key, so a late answer never closes a newer text. */
  revision = 0;

  constructor(
    kept: TaskFields,
    private readonly send: (fields: Partial<TaskFields>) => Promise<TaskFields>,
    private readonly tell: (state: SaverState) => void
  ) {
    this.#kept = pick(kept);
    this.#now = pick(kept);
  }

  get fields(): TaskFields {
    return { ...this.#now };
  }
  /** What is still to be saved, a text that is too long included. */
  get waiting(): Name[] {
    return NAMES.filter((name) => {
      // A task needs a name. While the field is empty, the last one counts.
      if (name === 'name' && !this.#now.name.trim()) return false;
      return this.#unsure.has(name) || this.#now[name] !== this.#kept[name];
    });
  }
  get state(): SaverState {
    return {
      waits: this.waiting.length > 0,
      saving: this.#writing !== undefined,
      failure: this.#failure,
    };
  }

  write(fields: Partial<TaskFields>, isTyping = false): void {
    this.revision++;
    this.#now = { ...this.#now, ...fields };
    this.#failure = undefined;
    this.#since ??= Date.now();
    clearTimeout(this.#timer);
    const left = this.#since + LONGEST - Date.now();
    const pause = isTyping ? Math.max(0, Math.min(PAUSE, left)) : 0;
    this.#timer = setTimeout(() => void this.flush(), pause);
    this.tell(this.state);
  }

  /** The task as it is kept now, read again. False: something waits here, so the page stays as it is. */
  follow(kept: TaskFields): boolean {
    const { waits, saving } = this.state;
    if (waits || saving || this.#isStopped) return false;
    this.#kept = pick(kept);
    this.#now = pick(kept);
    return true;
  }

  /** Before the changes are thrown away. Resolves when no save runs any more; none begins after it. */
  async stop(): Promise<void> {
    this.#isStopped = true;
    clearTimeout(this.#timer);
    await this.#writing;
  }

  /** Saves all that waits. False if something is left. What failed is only tried once more with `again`. */
  async flush(again = false): Promise<boolean> {
    clearTimeout(this.#timer);
    let mayTry = again;
    for (;;) {
      await this.#writing;
      // Somebody else who waited may have begun the next one.
      if (this.#writing) continue;
      if (this.waiting.length === 0) return true;
      const names = this.waiting.filter((name) => this.#fits(name));
      if (this.#isStopped || names.length === 0) return false;
      if (this.#failure !== undefined && !mayTry) return false;
      mayTry = false;
      this.#writing = this.#save(names).finally(() => {
        this.#writing = undefined;
        this.tell(this.state);
      });
    }
  }

  #fits(name: Name): boolean {
    return (
      (name !== 'name' && name !== 'description') ||
      tooMuch(name, this.#now[name]) === 0
    );
  }

  async #save(names: Name[]): Promise<void> {
    this.#since = null;
    const sent = Object.fromEntries(
      names.map((name) => [name, this.#now[name]])
    ) as Partial<TaskFields>;
    for (const name of names) this.#unsure.add(name);
    this.tell({ ...this.state, saving: true });
    try {
      const kept = await this.send(sent);
      this.#kept = pick(kept);
      for (const name of names) {
        this.#unsure.delete(name);
        // The app may have cleaned a character away. What was written since then stays.
        if (this.#now[name] === sent[name])
          this.#now = { ...this.#now, [name]: this.#kept[name] };
      }
      this.#failure = undefined;
    } catch (error) {
      this.#failure = error ?? new Error('not saved');
    }
  }
}

const NAMES = [
  'name',
  'description',
  'list',
  'priority',
  'start',
  'end',
] as const satisfies readonly Name[];
const pick = (from: TaskFields): TaskFields => ({
  name: from.name,
  description: from.description,
  list: from.list,
  priority: from.priority,
  start: from.start,
  end: from.end,
});
