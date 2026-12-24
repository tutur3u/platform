import { existsSync, writeFileSync } from 'node:fs';

/** Remembers that somebody has started here, so the first page comes once. */
export class FirstStart {
  readonly #path: string;
  /** False where the app has no planner of its own yet. */
  readonly hasPlanner: boolean;
  #isDone: boolean;

  constructor(
    path: string,
    hasPlanner: boolean,
    /** Lumen's folder of this app. Older versions noted no start with Lumen. */
    lumenFolder?: string
  ) {
    this.#path = path;
    this.hasPlanner = hasPlanner;
    this.#isDone =
      existsSync(path) ||
      (lumenFolder !== undefined && existsSync(lumenFolder));
  }

  get isDone(): boolean {
    return this.#isDone;
  }

  /** The person has chosen, or has signed in, which is a choice too. */
  done(): void {
    this.#isDone = true;
    try {
      writeFileSync(this.#path, '', { mode: 0o600 });
    } catch {
      // The page comes once more at the next start, and nothing is lost.
      console.warn('[this-mac] The first start could not be noted');
    }
  }
}
