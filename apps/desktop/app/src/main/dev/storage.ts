import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { Layout } from '../this-mac/database.ts';
import { isThere, namesIn } from '../this-mac/disk.ts';
import { Places } from '../this-mac/places.ts';

/**
 * Whether the planner, Habits, Home or the vision boards would open an entry
 * with this name. The disk of a Mac takes "THIS MAC" and "Thiſ Mac" for
 * "This Mac".
 */
const isOurs = (name: string): boolean =>
  /^(?:this mac|vision board|habits-|home-layout-)/.test(
    name.normalize('NFKC').toLowerCase()
  );

/**
 * A link, or a second name for the same file, could lead to the data of
 * another app. Neither is ever made here.
 */
function isPlain(path: string): boolean {
  const stat = lstatSync(path);
  if (stat.isDirectory())
    return namesIn(path).every((name) => isPlain(join(path, name)));
  return stat.isFile() && stat.nlink === 1;
}

/** Looks at names only, and reads no file. Anything unclear is a no. */
export function isOwnStorage(folder: string): boolean {
  try {
    if (!isThere(folder)) return true;
    return (
      lstatSync(folder).isDirectory() &&
      namesIn(folder)
        .filter(isOurs)
        .every((name) => isPlain(join(folder, name)))
    );
  } catch {
    return false;
  }
}

/** Looks again before each step, and not only when the app starts. */
export class DevPlaces extends Places {
  readonly #check: () => void;

  constructor(root: string, check: () => void, layout?: Layout) {
    super(root, layout, check);
    this.#check = check;
  }
  override which() {
    this.#check();
    return super.which();
  }
  override use(...given: Parameters<Places['use']>) {
    this.#check();
    super.use(...given);
  }
  override open(id: string) {
    this.#check();
    return super.open(id);
  }
  override withData() {
    this.#check();
    return super.withData();
  }
  override fresh() {
    this.#check();
    return super.fresh();
  }
  override deleteAll() {
    this.#check();
    super.deleteAll();
  }
}
