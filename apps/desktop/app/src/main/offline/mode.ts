import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { unfinished } from '../account-renewal.ts';
import { comes, isComing, isOn, set } from './gate.ts';
import { isUnderWay } from './under-way.ts';

/** `turn` goes up with each choice, so an older one can't undo a newer one. */
type Saved = { on: boolean; turn: number };

function read(path: string): Saved {
  try {
    const { on, turn } = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof on === 'boolean' && Number.isSafeInteger(turn) && turn >= 0)
      return { on, turn };
  } catch (error) {
    // There is no such file: nobody has ever turned it on.
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { on: false, turn: 0 };
  }
  // It may have been on. The app says so, and it can be turned off again.
  return { on: true, turn: 0 };
}

export type ModeHost = {
  /** Ends what is open. False: the person stays with it, so nothing changes. */
  leave(): Promise<boolean>;
  /** Before it goes off. False: something here isn't saved, so it stays on. */
  mayEnd?(): Promise<boolean>;
  /** Something else is not finished, so the mode did not come on. */
  busy(): void;
  /** The choice holds, or it was called off. */
  changed(): void;
  /** It holds now, but the next start will not know of it. */
  notSaved(): void;
};

/**
 * The switch of Offline mode, and the file that remembers it. It says nothing
 * about an account: the sign-in stays as it is, and is not renewed meanwhile.
 */
export class OfflineMode {
  readonly #path: string;
  readonly #host: ModeHost;
  #saved: Saved;
  #isEnding = false;

  /** Before the app is ready, so that not one request goes out before it. */
  constructor(path: string, host: ModeHost) {
    this.#path = path;
    this.#host = host;
    this.#saved = read(path);
    set(this.#saved.on);
  }

  get turn(): number {
    return this.#saved.turn;
  }

  /** True once it is as asked. A second call during the first does nothing. */
  async choose(on: boolean): Promise<boolean> {
    if (isComing() || this.#isEnding) return false;
    if (on === isOn()) return true;
    if (on) {
      comes(true);
      try {
        if (!(await this.#host.leave())) return false;
        // An answer may bring the next sign-in, or say that something was
        // saved. So it must not be cut off.
        for (let last = unfinished(); last; last = unfinished()) await last;
        // None begins while the mode comes, so this one was there before.
        if (isUnderWay()) {
          this.#host.busy();
          return false;
        }
        set(true);
      } finally {
        comes(false);
        if (!isOn()) this.#host.changed();
      }
    } else {
      this.#isEnding = true;
      try {
        if ((await this.#host.mayEnd?.()) === false) return false;
        set(false);
      } finally {
        this.#isEnding = false;
        // The menu has changed its mark by itself.
        if (isOn()) this.#host.changed();
      }
    }
    const isSaved = this.#save(on);
    this.#host.changed();
    if (!isSaved) this.#host.notSaved();
    return true;
  }

  #save(on: boolean): boolean {
    this.#saved = { on, turn: this.#saved.turn + 1 };
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      writeFileSync(next, JSON.stringify(this.#saved), { mode: 0o600 });
      renameSync(next, this.#path);
      return true;
    } catch {
      return false;
    }
  }
}
