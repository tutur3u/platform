import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { exactly, list, words } from '../pages/check.ts';

const name = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/;
const form = exactly({
  key: words(64, /^[a-f0-9]{64}$/),
  ids: list(words(120, name), 256, 1),
});

/**
 * The names of the models that this very key was offered, so that Chat has them
 * after a restart without sending the key again. `seal` belongs to one saved
 * key: with another key, or none, the list doesn't count any more.
 */
export function keptModels(path: string) {
  return {
    read(seal: string | null): string[] | null {
      if (seal === null) return null;
      try {
        const kept = form(JSON.parse(readFileSync(path, 'utf8')));
        return kept.key === seal ? (kept.ids as string[]) : null;
      } catch {
        return null;
      }
    },
    /** Not kept is no fault: the next check brings the list again. */
    write(seal: string | null, ids: readonly string[]): void {
      if (seal === null) return;
      try {
        const next = `${path}.new`;
        writeFileSync(next, JSON.stringify({ key: seal, ids }), {
          mode: 0o600,
        });
        renameSync(next, path);
      } catch {
        console.warn('[Val] The list of models could not be kept');
      }
    },
  };
}
