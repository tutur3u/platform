import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { Keychain } from '../this-mac/keys.ts';
import { line } from '../profile/account.ts';

/** What the menu shows of an account that isn't active. */
export type Known = { name: string; email: string; picture: string };

const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
/** As text, the largest picture that `readPicture` takes, and a little more. */
const MOST_PICTURE = 1_340_000;
/** Twice as many as there can be accounts. */
const MOST_NAMES = 20;
const MARK = /^[0-9a-f]{64}$/;

const knownFrom = (value: unknown): Known | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { name, email, picture } = value as Record<string, unknown>;
  const isPicture =
    typeof picture === 'string' &&
    picture.length <= MOST_PICTURE &&
    PICTURE.test(picture);
  return {
    ...{ name: line(name), email: line(email) },
    picture: isPicture ? picture : '',
  };
};

/**
 * What the app shows of accounts, sealed with its key. Without the file it
 * still works, and has nothing to show until the website has answered.
 */
export class Kept<Value extends object> {
  readonly #path: string;
  readonly #keychain: Keychain;
  readonly #changed: () => void;
  /** Checks what is to be kept, or what the file holds. */
  readonly #from: (value: unknown) => Value | null;
  readonly #known = new Map<string, Value>();
  /** Whoever signed out before the file was read. Null once it has been. */
  #early: Set<string> | null = new Set();
  /** The file is there and does not open. What it holds, nobody can tell. */
  #isClosed = false;
  /** Only this one may stay (null: nobody). Undefined: that isn't asked for. */
  #only: string | null | undefined;
  /** Whoever the website was already asked about in this run of the app. */
  readonly #asked = new Set<string>();
  /** One write after the other, the newest last. */
  #turn: Promise<void>;

  constructor(
    path: string,
    keychain: Keychain,
    changed: () => void,
    from: (value: unknown) => Value | null
  ) {
    this.#from = from;
    this.#path = path;
    this.#keychain = keychain;
    this.#changed = changed;
    this.#turn = this.#read().finally(() => {
      this.#early = null;
      this.#sweep();
      this.#changed();
    });
  }

  of(mark: string | null): Value | null {
    return (mark && this.#known.get(mark)) || null;
  }

  /**
   * Surely nothing is stored of this one, and nobody has asked for it since the
   * app started. False while the file is still being read, or if it can't be.
   */
  isMissing(mark: string): boolean {
    const isSure = this.#early === null && !this.#isClosed;
    return isSure && !this.#known.has(mark) && !this.#asked.has(mark);
  }

  /** The one question for what is missing has left. The next start may again. */
  wasAsked(mark: string): void {
    this.#asked.add(mark);
  }

  /** True if it is something new. */
  keep(mark: string, value: Value): boolean {
    const next = this.#from(value);
    if (!next || !MARK.test(mark)) return false;
    const before = this.#known.get(mark);
    if (JSON.stringify(before) === JSON.stringify(next)) return false;
    this.#known.set(mark, next);
    this.#early?.delete(mark);
    this.#save();
    return true;
  }

  forget(mark: string): void {
    this.#early?.add(mark);
    const isGone = this.#known.delete(mark);
    // One that does not open goes as a whole, because it may name this one.
    if (isGone || this.#early || this.#isClosed) this.#save();
  }

  /** For an app with one account: whoever isn't this one has left. */
  keepOnly(mark: string | null): void {
    this.#only = mark;
    // Whoever signs in after a sign-out is new here.
    if (mark === null) this.#asked.clear();
    if (!this.#early) this.#sweep();
  }

  #sweep(): void {
    if (this.#only === undefined) return;
    let isLess = this.#only === null;
    for (const mark of [...this.#known.keys()])
      if (mark !== this.#only) isLess = this.#known.delete(mark) || isLess;
    if (isLess) this.#save();
  }

  /** Once all of it is on the disk. */
  get saved(): Promise<void> {
    return this.#turn;
  }

  async #read(): Promise<void> {
    let sealed: Buffer;
    try {
      sealed = readFileSync(this.#path);
    } catch (error) {
      this.#isClosed = (error as NodeJS.ErrnoException).code !== 'ENOENT';
      return;
    }
    try {
      const { result } = await this.#keychain.decryptStringAsync(sealed);
      const all: unknown = JSON.parse(result);
      for (const [mark, value] of Object.entries(all ?? {})) {
        const known = this.#from(value);
        // Whoever is active may have been read in the meantime.
        if (!known || !MARK.test(mark) || this.#known.has(mark)) continue;
        if (!this.#early?.has(mark)) this.#known.set(mark, known);
      }
    } catch {
      this.#isClosed = true;
      console.warn('[accounts] The names could not be read');
    }
  }

  #save(): void {
    this.#turn = this.#turn.then(async () => {
      try {
        if (this.#known.size === 0) return rmSync(this.#path, { force: true });
        const all = Object.fromEntries([...this.#known].slice(-MOST_NAMES));
        const sealed = await this.#keychain.encryptStringAsync(
          JSON.stringify(all)
        );
        const next = `${this.#path}.new`;
        writeFileSync(next, sealed, { mode: 0o600 });
        renameSync(next, this.#path);
      } catch {
        console.warn('[accounts] The names could not be saved');
      }
    });
  }
}

/** Names and pictures of the accounts, for the menu at the name. */
export class Names extends Kept<Known> {
  constructor(path: string, keychain: Keychain, changed: () => void) {
    super(path, keychain, changed, knownFrom);
  }
}
