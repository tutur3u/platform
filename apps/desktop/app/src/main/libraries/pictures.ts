import { createHash } from 'node:crypto';
import { Kept } from '../accounts/names.ts';
import type { ReadPicture } from '../profile/account.ts';
import { pictureAddress } from '../profile/picture-address.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { Library } from './list.ts';

/** A small picture, and the address that it was made from. */
type Small = { from: string; picture: string };
/** Those of one person, by the id of the library. */
type Pictures = Record<string, Small>;

/** Makes a picture small, in a page without any rights. Null: it can't. */
export type Draw = (picture: string) => Promise<string | null>;

const PICTURE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;
/** As text, and more than the small one can take. */
const MOST_PICTURE = 24_000;
/** One that could not be read is not asked for again before that. */
const AGAIN_MS = 5 * 60_000;

/** One-way, so that the file names nobody without being opened. */
const markOf = (person: string): string =>
  createHash('sha256').update(person).digest('hex');

function picturesFrom(value: unknown): Pictures | null {
  if (typeof value !== 'object' || value === null) return null;
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, one]) => {
      const { from, picture } = (one ?? {}) as Record<string, unknown>;
      const address = pictureAddress(from);
      return address &&
        typeof picture === 'string' &&
        picture.length <= MOST_PICTURE &&
        PICTURE.test(picture)
        ? [[id, { from: address, picture }]]
        : [];
    })
  );
}

/**
 * The pictures of the libraries of whoever is signed in, small and sealed on
 * this Mac, so they are there offline too. They go with the sign-in.
 */
export class LibraryPictures {
  readonly #kept: Kept<Pictures>;
  readonly #read: ReadPicture;
  readonly #isOffline: () => boolean;
  readonly #clock: () => number;
  #changed: () => void = () => {};
  #draw: Draw | null = null;
  #person: string | null = null;
  /** Ends what is under way, once nobody may read it any more. */
  #turn = new AbortController();
  /** Until the window says something else, nothing is read. */
  #isHere = true;
  #libraries: readonly Library[] = [];
  /** When each address was asked for last. */
  readonly #asked = new Map<string, number>();
  #isBusy = false;

  constructor(host: {
    path: string;
    keychain: Keychain;
    read: ReadPicture;
    /** The person wants nothing to leave this Mac now. */
    isOffline(): boolean;
    clock?: () => number;
  }) {
    this.#read = host.read;
    this.#isOffline = host.isOffline;
    this.#clock = host.clock ?? Date.now;
    this.#kept = new Kept(
      host.path,
      host.keychain,
      () => this.#changed(),
      picturesFrom
    );
  }

  onChange(run: () => void): void {
    this.#changed = run;
  }

  /** The page that draws them. Without one, those that are kept still show. */
  drawWith(draw: Draw): () => void {
    this.#draw = draw;
    return () => {
      if (this.#draw !== draw) return;
      this.#draw = null;
      // The next window says itself which place is chosen.
      this.staysHere(true);
    };
  }

  /**
   * With this Mac chosen, nothing is read, and what is under way ends. Those
   * that are kept still show.
   */
  staysHere(is: boolean): void {
    if (is && !this.#isHere) this.#stop();
    this.#isHere = is;
  }

  /** Null: nobody is signed in. Undefined: somebody is, and nobody knows who. */
  belongsTo(person: string | null | undefined): void {
    if (person !== undefined) this.#kept.keepOnly(person && markOf(person));
    if ((person ?? null) === this.#person) return;
    this.#stop();
    this.#person = person ?? null;
    this.#libraries = [];
    this.#asked.clear();
  }

  /** An address that holds the picture itself. Empty without one. */
  of({ id, pictureAt }: Library): string {
    // The one from before stays until the new one is there.
    return (pictureAt && this.#all.get(id)?.picture) || '';
  }

  /** Reads what is new, one after the other. */
  async look(libraries: readonly Library[]): Promise<void> {
    this.#libraries = libraries;
    if (this.#isBusy) return;
    this.#isBusy = true;
    try {
      // What the file has need not be read again.
      await this.#kept.saved;
      for (;;) {
        this.#tidy();
        const next = this.#next();
        if (!next) return;
        await this.#bring(next.id, next.from, next.draw);
      }
    } finally {
      this.#isBusy = false;
    }
  }

  #stop(): void {
    this.#turn.abort();
    this.#turn = new AbortController();
  }

  get #all(): Map<string, Small> {
    const mark = this.#person && markOf(this.#person);
    return new Map(Object.entries(this.#kept.of(mark) ?? {}));
  }

  #next(): { id: string; from: string; draw: Draw } | null {
    const draw = this.#draw;
    if (!this.#person || !draw || this.#isHere || this.#isOffline())
      return null;
    const all = this.#all;
    const now = this.#clock();
    for (const { id, pictureAt: from } of this.#libraries) {
      if (!from || all.get(id)?.from === from) continue;
      if (now - (this.#asked.get(from) ?? -Infinity) < AGAIN_MS) continue;
      return { id, from, draw };
    }
    return null;
  }

  /**
   * Those of libraries that are gone, or have no picture any more, go. Two with
   * the same address share what was read once.
   */
  #tidy(): void {
    // Without a list, nobody knows yet which are gone.
    if (!this.#person || this.#libraries.length === 0) return;
    const all = this.#all;
    const read = new Map([...all.values()].map((one) => [one.from, one]));
    const next = this.#libraries.flatMap(({ id, pictureAt }) => {
      const one = pictureAt && (read.get(pictureAt) ?? all.get(id));
      return one ? [[id, one] as const] : [];
    });
    if (next.length === 0 && all.size === 0) return;
    if (this.#kept.keep(markOf(this.#person), Object.fromEntries(next)))
      this.#changed();
  }

  async #bring(id: string, from: string, draw: Draw): Promise<void> {
    const person = this.#person;
    const { signal } = this.#turn;
    this.#asked.set(from, this.#clock());
    try {
      const whole = await this.#read(from, signal);
      const picture = whole && !signal.aborted ? await draw(whole) : null;
      if (!picture || !person || signal.aborted) return;
      const next = Object.fromEntries([...this.#all, [id, { from, picture }]]);
      if (this.#kept.keep(markOf(person), next)) this.#changed();
    } catch {
      // The logo stays, or the picture from before.
    } finally {
      // One that was ended is no failure, so it need not wait.
      if (signal.aborted) this.#asked.delete(from);
    }
  }
}
