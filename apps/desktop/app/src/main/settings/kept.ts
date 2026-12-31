import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  type Kept,
  type KeptName,
  keptIn,
} from '../../shared/settings-kept.ts';

/**
 * Remembers on this Mac what somebody closed or folded in Settings, over
 * restarts and updates. It says nothing about an account.
 */
export class SettingsKept {
  readonly #path: string;
  #now: Kept = {};

  constructor(path: string) {
    this.#path = path;
    try {
      this.#now = keptIn(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      // Nobody closed anything yet, or the file is damaged: all is as it comes.
    }
  }

  get state(): Kept {
    return this.#now;
  }

  keep(name: KeptName, on: boolean): void {
    if (this.#now[name] === on) return;
    this.#now = { ...this.#now, [name]: on };
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const beside = `${this.#path}.new`;
      writeFileSync(beside, JSON.stringify(this.#now), { mode: 0o600 });
      renameSync(beside, this.#path);
    } catch {
      console.warn('[settings] What was closed could not be saved');
    }
  }
}
