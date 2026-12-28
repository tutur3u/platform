import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { ModelName } from '../../shared/ai-models.ts';
import { type Check, exactly, words } from '../pages/check.ts';

export const modelName = {
  provider: words(40, /^[a-z0-9-]+$/),
  model: words(200, /^\P{Cc}+$/u),
};
const read = exactly(modelName) as Check<ModelName>;

/**
 * The model that Chat offers first. It is kept here and never in Lumen's
 * settings: what works by itself there takes its model from those, so a model
 * on the internet that is chosen for Chat would get that work too.
 *
 * The file holds the two names and nothing else.
 */
export class ChatModel {
  readonly #path: string;
  #chosen: ModelName | null = null;

  constructor(path: string) {
    this.#path = path;
    try {
      this.#chosen = read(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      // Nothing was chosen, or the file is damaged. That is no choice either.
    }
  }

  get chosen(): ModelName | null {
    return this.#chosen;
  }

  /** Throws when it can't be kept. Then the last choice still counts. */
  choose(chosen: ModelName | null): void {
    if (chosen === null) rmSync(this.#path, { force: true });
    else {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      writeFileSync(next, JSON.stringify(read(chosen)), { mode: 0o600 });
      renameSync(next, this.#path);
    }
    this.#chosen = chosen;
  }
}
