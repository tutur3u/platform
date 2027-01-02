import { readAccountAt, type WebFor } from '../account-web.ts';
import type { Identity } from '../identity.ts';
import type { KnownAnswer } from '../known-answer.ts';
import type { Draw, LibraryPictures } from './pictures.ts';
import { isLibraryAt, type Library, readLibraries } from './list.ts';

const PATH = '/api/v1/workspaces?limit=50';
/** Names older than this are asked for again when the menu opens. */
const FRESH_MS = 5 * 60_000;

export type LibrariesHost = {
  webFor: WebFor;
  /** Who is signed in now. Undefined if that cannot be read. */
  person(): Promise<Identity | null | undefined>;
  known: KnownAnswer<Library[]>;
  /** The person wants nothing to leave this Mac now. */
  isOffline(): boolean;
  /** Without it, every library has the logo. */
  pictures?: LibraryPictures;
  clock?: () => number;
};

/**
 * The libraries of the person who is signed in. The account is asked once for
 * each person, and when the menu opens later on. Nothing asks by itself.
 */
export class Libraries {
  readonly #host: LibrariesHost;
  readonly #clock: () => number;
  /** Null for nobody, and while the sign-in can't be read. */
  #person: string | null = null;
  /** False while the sign-in is changing. */
  #isCertain = false;
  #all: readonly Library[] = [];
  /** Whom the account was asked for last, and when it last answered. */
  #askedFor: string | null = null;
  #answeredAt = -Infinity;
  #isAsking = false;
  readonly #listeners = new Set<() => void>();

  constructor(host: LibrariesHost) {
    this.#host = host;
    this.#clock = host.clock ?? Date.now;
    host.pictures?.onChange(() => this.#tell());
  }

  get all(): readonly Library[] {
    return this.#all;
  }

  /** The person wants nothing to leave this Mac now. */
  get isOffline(): boolean {
    return this.#host.isOffline();
  }

  /** An address that holds its picture. Empty without one. */
  pictureOf(library: Library): string {
    return this.#host.pictures?.of(library) ?? '';
  }

  /** The page that makes the pictures small. Returns what ends it. */
  drawWith(draw: Draw): (() => void) | undefined {
    return this.#host.pictures?.drawWith(draw);
  }

  /** This Mac is chosen, or no longer. Then no picture is read. */
  staysHere(is: boolean): void {
    this.#host.pictures?.staysHere(is);
  }

  /** The library that an address of our website means with this word. */
  at(word: string): Library | null {
    return this.#all.find((library) => isLibraryAt(library, word)) ?? null;
  }

  /**
   * For a click that comes later: gives the library then, or null if it is no
   * longer one of theirs, or if somebody else may have signed in.
   */
  hold({ id }: Library): () => Library | null {
    const person = this.#person;
    return () => {
      if (!this.#isCertain || person !== this.#person) return null;
      return this.#all.find((library) => library.id === id) ?? null;
    };
  }

  /** Returns what ends it. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  signInChanging(): void {
    this.#isCertain = false;
  }

  signInSettled(next: Identity | null | undefined): void {
    const person = next?.person ?? null;
    if (person !== this.#person) {
      this.#askedFor = null;
      this.#answeredAt = -Infinity;
    }
    this.#host.pictures?.belongsTo(next && person);
    this.#person = person;
    this.#isCertain = person !== null;
    // A sign-in that can't be read is still somebody's, so the file stays.
    this.#all = (next !== undefined && this.#host.known.of(person)) || [];
    this.#tell();
  }

  /** The sidebar shows the name of one. It says so at every change. */
  shown(): void {
    if (this.#person !== this.#askedFor) void this.#ask();
    void this.#host.pictures?.look(this.#all);
  }

  /** The person looks at the list. */
  opened(): void {
    if (this.#clock() - this.#answeredAt > FRESH_MS) void this.#ask();
  }

  async #ask(): Promise<void> {
    const { webFor, known, isOffline } = this.#host;
    const person = this.#person;
    if (person === null || this.#isAsking || isOffline()) return;
    this.#isAsking = true;
    try {
      const before = await this.#host.person();
      if (before?.person !== person || isOffline()) return;
      this.#askedFor = person;
      const web = webFor(person, () => person === this.#person);
      const found = readLibraries(await readAccountAt(web, PATH));
      const after = await this.#host.person();
      if (!found || after?.person !== person || person !== this.#person) return;
      known.keep(person, found);
      this.#all = found;
      this.#answeredAt = this.#clock();
      void this.#host.pictures?.look(found);
      this.#tell();
    } catch {
      // The names from before stay, and the menu asks again.
    } finally {
      this.#isAsking = false;
      // Whoever came meanwhile had to wait.
      if (person !== this.#person) this.#tell();
    }
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}
