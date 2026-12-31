import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  isValueOf,
  type LocalChoice,
  type LocalChoices,
  USUAL_LOCAL,
} from '../../shared/choices/calls.ts';

/**
 * The choices of this Mac: for whoever uses it without an account, and those
 * that no account has. They stay when somebody signs in or out, and no account
 * ever hears of them.
 */
export class OwnChoices {
  readonly #path: string;
  /** Only what somebody chose, so that a new usual value reaches the rest. */
  #chosen: Partial<Record<LocalChoice, string>> = {};

  constructor(path: string) {
    this.#path = path;
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof saved !== 'object' || saved === null) return;
      for (const choice of Object.keys(USUAL_LOCAL) as LocalChoice[]) {
        const value = (saved as Record<string, unknown>)[choice];
        if (isValueOf(choice, value)) this.#chosen[choice] = value;
      }
    } catch {
      // The first time, or a damaged file.
    }
  }

  all(): LocalChoices {
    return { ...USUAL_LOCAL, ...this.#chosen } as LocalChoices;
  }

  /** Throws if it can't be saved. Then nothing has changed. */
  set(choice: LocalChoice, value: string): LocalChoices {
    const chosen = { ...this.#chosen, [choice]: value };
    // Written beside it first, so a crash cannot leave half a file.
    const next = `${this.#path}.new`;
    writeFileSync(next, JSON.stringify(chosen), { mode: 0o600 });
    renameSync(next, this.#path);
    this.#chosen = chosen;
    return this.all();
  }
}
