import { lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Layout } from '../this-mac/database.ts';
import { isThere, namesIn } from '../this-mac/disk.ts';
import { Places } from '../this-mac/places.ts';

/** The disk of a Mac takes "THIS MAC" and "Thiſ Mac" for "This Mac". */
const onDisk = (name: string): string => name.normalize('NFKC').toLowerCase();

/**
 * Whether the planner, Habits, Track or the vision boards would open an entry with
 * this name. The records of the apps are looked at on their own: whatever is wrong
 * there closes none of these.
 */
const isOurs = (name: string): boolean =>
  /^(?:this mac(?! records$)|vision board|habits-|home-layout-|pomodoro-)/.test(
    onDisk(name)
  );

/**
 * A link, or a second name for the same file, could lead to the data of
 * another app. Neither is ever made here. Of a folder with the name `closed`,
 * only the folder itself is looked at.
 */
function isPlain(path: string, closed?: string): boolean {
  const stat = lstatSync(path);
  if (stat.isDirectory())
    return (
      basename(path) === closed ||
      namesIn(path).every((name) => isPlain(join(path, name), closed))
    );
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

/**
 * The same for the records of one app, so that a link in one closes no other.
 * What an app keeps in `files` comes and goes while this looks, and can be a
 * lot. So whoever opens a file in there has to look at that file.
 */
export function isOwnRecords(root: string): boolean {
  const all = dirname(root);
  const own = onDisk(basename(root));
  try {
    if (!isThere(all)) return true;
    return (
      lstatSync(all).isDirectory() &&
      namesIn(all)
        .filter((name) => onDisk(name).startsWith(own))
        .every((name) => isPlain(join(all, name), 'files'))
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
