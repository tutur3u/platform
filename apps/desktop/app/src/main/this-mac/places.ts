import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type Layout, PLANNER } from './database.ts';
import { flush, isThere, makeFolder, namesIn, writeWhole } from './disk.ts';
import { isId } from './fields.ts';
import { Place } from './place.ts';

/** Another place that can be opened, with the day of its last change. */
export type OtherPlace = { id: string; changed: number };

export type Which =
  /** Nothing was ever saved here. The first entry makes the place. */
  | { state: 'first' }
  | { state: 'use'; place: Place; others: OtherPlace[] }
  /** The place in use is gone. Nothing is created by itself. */
  | { state: 'gone'; others: OtherPlace[] }
  /** Several have data, and nothing says which one was in use. */
  | { state: 'ask'; others: OtherPlace[] };

/** Nothing can be opened any more, but files are left. The next look goes on. */
export class NotAllDeleted extends Error {}

/** The folder "This Mac": all places, and which one is in use. */
export class Places {
  readonly root: string;
  readonly #layout: Layout;

  readonly checkAccess?: () => void;
  constructor(
    root: string,
    layout: Layout = PLANNER,
    checkAccess?: () => void
  ) {
    this.checkAccess = checkAccess;
    this.root = root;
    this.#layout = layout;
  }

  get #current() {
    return join(this.root, 'current');
  }
  get #leaving() {
    return `${this.root}.deleting`;
  }

  /** Throws if something can't be read; then nothing may be offered. */
  which(): Which {
    try {
      this.#finishDeleting();
    } catch (error) {
      // Not a reason to stay closed: no place is in there any more.
      const { code = '' } = error as NodeJS.ErrnoException;
      console.warn('[this-mac] Files to delete are left', code);
    }
    const all = this.#withData();
    const id = this.#named();
    if (id) {
      const place = all.find((one) => one.id === id);
      const others = this.#facts(all.filter((one) => one !== place));
      return place
        ? { state: 'use', place, others }
        : { state: 'gone', others };
    }
    const [only, ...more] = all;
    if (!only) return { state: 'first' };
    if (more.length > 0) return { state: 'ask', others: this.#facts(all) };
    this.use(only);
    return { state: 'use', place: only, others: [] };
  }

  /** From here on, the place counts as used. */
  use(place: Place): void {
    writeWhole(this.#current, place.id);
  }

  open(id: string): Place {
    const place = this.#withData().find((one) => one.id === id);
    if (!place) throw new Error('This place is gone');
    return place;
  }

  /** All places that can be opened, the one changed last first. */
  withData(): OtherPlace[] {
    return this.#facts(this.#withData());
  }

  /**
   * A folder to begin in, always a new one. A folder without a database may
   * hold the only key to a database that comes back from the Trash.
   */
  fresh(): Place {
    makeFolder(this.root);
    makeFolder(join(this.root, 'places'));
    return this.#place(randomUUID());
  }

  /** Everything: all places, copies and files aside. */
  deleteAll(): void {
    if (!isThere(this.root)) return;
    // What is left from the last time would be in the way.
    this.#finishDeleting();
    // In one step, so a stop can't leave half of it behind.
    renameSync(this.root, this.#leaving);
    try {
      flush(dirname(this.root));
      this.#finishDeleting();
    } catch (cause) {
      throw new NotAllDeleted('Files are left', { cause });
    }
  }
  #finishDeleting(): void {
    if (isThere(this.#leaving)) rmSync(this.#leaving, { recursive: true });
  }

  #place(id: string): Place {
    return new Place(
      join(this.root, 'places', id),
      join(this.root, 'check'),
      this.#layout,
      this.checkAccess
    );
  }
  #all(): Place[] {
    return namesIn(join(this.root, 'places'))
      .filter(isId)
      .map((id) => this.#place(id));
  }
  #withData(): Place[] {
    return this.#all().filter((place) => place.hasData());
  }

  /** Null if the file is missing or holds something else than an ID. */
  #named(): string | null {
    if (!isThere(this.#current)) return null;
    const id = readFileSync(this.#current, 'utf8');
    return isId(id) ? id : null;
  }

  #facts(places: Place[]): OtherPlace[] {
    return places
      .map((place) => ({ id: place.id, changed: place.changed() }))
      .sort((a, b) => b.changed - a.changed);
  }
}
