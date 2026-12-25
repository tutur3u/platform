import { appendFileSync, readFileSync } from 'node:fs';

/** The versions that were downloaded, each time in a line of its own. */
export class TriedUpdates {
  readonly #file: string;
  constructor(file: string) {
    this.#file = file;
  }

  add(version: string): void {
    try {
      appendFileSync(this.#file, `${version}\n`);
    } catch {
      console.warn('[updater] A downloaded version could not be noted');
    }
  }

  /** Zero if nothing is known. */
  times(version: string): number {
    try {
      const lines = readFileSync(this.#file, 'utf8').split('\n');
      return lines.filter((line) => line === version).length;
    } catch {
      return 0;
    }
  }
}
