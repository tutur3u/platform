import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const markOf = (person: string) =>
  createHash('sha256').update(person).digest('hex');

/**
 * What the account of one person said last, so that the app can show it at
 * once. The file holds that answer and a one-way mark of the person. It goes
 * when somebody else is signed in, or nobody.
 */
export class KnownAnswer<Answer> {
  readonly #path: string;
  readonly #remove: (path: string) => void;
  #owner: string | null = null;
  #answer: Answer | null = null;
  /** What the file holds. An answer that nobody has seen yet is not in it. */
  #saved: Answer | null = null;

  /** `read` checks what the file holds, and gives null for anything else. */
  constructor(
    path: string,
    read: (saved: unknown) => Answer | null,
    remove: (path: string) => void = (file) => rmSync(file, { force: true })
  ) {
    this.#remove = remove;
    this.#path = path;
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const { owner, answer } = (saved ?? {}) as Record<string, unknown>;
      if (typeof owner !== 'string') return;
      this.#owner = owner;
      this.#saved = read(answer);
      this.#answer = this.#saved;
    } catch {
      // The first time, or a damaged file.
    }
  }

  /** Null for somebody else, whose answer is then gone. */
  of(person: string | null): Answer | null {
    if (person !== null && markOf(person) === this.#owner) return this.#answer;
    if (this.#owner !== null) this.#clear();
    return null;
  }

  /** Only what is in the file. */
  savedOf(person: string): Answer | null {
    return this.of(person) && this.#saved;
  }

  /** Until the app ends, and never in the file: nobody has opened the page. */
  hold(person: string, answer: Answer): void {
    // The file of somebody else goes first.
    this.of(person);
    this.#owner = markOf(person);
    this.#answer = answer;
  }

  /** `toFile` is the part of it that somebody has seen. */
  keep(person: string, answer: Answer, toFile = answer): void {
    this.#owner = markOf(person);
    this.#answer = answer;
    this.#saved = toFile;
    const saved = { owner: this.#owner, answer: toFile };
    this.#save(() => {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      writeFileSync(next, JSON.stringify(saved), { mode: 0o600 });
      renameSync(next, this.#path);
    });
  }

  #clear(): void {
    this.#owner = null;
    this.#answer = null;
    this.#saved = null;
    this.#save(() => this.#remove(this.#path));
  }

  /** Without the file, the app only has to ask the account first. */
  #save(write: () => void): void {
    try {
      write();
    } catch {
      console.warn('[account] The last answer could not be saved');
    }
  }
}
