import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** The version whose notice somebody has put away. Another one shows again. */
export class LaterFile {
  readonly #path: string;
  #version: string | null = null;

  constructor(path: string) {
    this.#path = path;
    try {
      const { version } = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof version === 'string') this.#version = version;
    } catch {
      // Without a file that can be read, the notice shows once more.
    }
  }

  has(version: string): boolean {
    return this.#version === version;
  }

  /** Null brings the notice back. Counts for this run even if the disk is full. */
  put(version: string | null): void {
    if (this.#version === version) return;
    this.#version = version;
    try {
      const beside = `${this.#path}.new`;
      writeFileSync(beside, JSON.stringify({ version }), { mode: 0o600 });
      renameSync(beside, this.#path);
    } catch {
      console.warn('[updates] "Later" could not be saved');
    }
  }
}
