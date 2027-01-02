import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** So many runs may end without the new version, as after a power loss. */
const ENDS = 2;

/**
 * In how many runs of this version a new one was ready. macOS installs it when the
 * app quits, so a version that runs again and again beside a ready one shows that
 * the installation doesn't work.
 */
export class MissedFile {
  readonly #path: string;
  readonly #version: string;
  #ends = 0;
  #isNoted = false;

  constructor(path: string, version: string) {
    this.#path = path;
    this.#version = version;
    try {
      const kept = JSON.parse(readFileSync(path, 'utf8'));
      if (kept.version === version && Number.isSafeInteger(kept.runs))
        this.#ends = Math.max(0, kept.runs);
    } catch {
      // Without a file that can be read, the counting begins again.
    }
  }

  /** A new version is ready in this run. True: earlier ones never came. */
  ready(): boolean {
    if (!this.#isNoted) {
      this.#isNoted = true;
      const kept = { version: this.#version, runs: this.#ends + 1 };
      try {
        const beside = `${this.#path}.new`;
        writeFileSync(beside, JSON.stringify(kept), { mode: 0o600 });
        renameSync(beside, this.#path);
      } catch {
        console.warn('[updates] A version that is ready could not be noted');
      }
    }
    return this.#ends >= ENDS;
  }
}
