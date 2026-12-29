import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  type Checked,
  checkFile,
  createDatabase,
  type Db,
  type Layout,
  LOGS,
  meta,
  openDatabase,
  PLANNER,
  setMeta,
} from './database.ts';
import {
  flush,
  isThere,
  makeFolder,
  moveNew,
  namesIn,
  newestDate,
  remove,
  writeWhole,
} from './disk.ts';
import {
  type FoundKey,
  isLaterKey,
  type Keychain,
  newKey,
  readKey,
  sealKey,
} from './keys.ts';

/**
 * Why a copy was made decides how many are kept. Those from before a new format
 * all stay: only they are sure to open in an older app, and no later one takes
 * their place. Only the first entry of a new kind makes one, so there are few.
 */
const KEPT = { daily: 7, weekly: 4, before: 3, format: Infinity } as const;
export type CopyKind = keyof typeof KEPT;

/** A state to go back to: a copy, or files that were moved aside. */
export type Earlier = {
  number: number;
  from: 'copy' | 'aside';
  /** The last change in it. Null: it has no entries. */
  changed: number | null;
  entries: number;
  format: number;
};

/** What the app found at the start, before it opened anything. */
export type Found =
  | { state: 'good'; key: Buffer }
  | { state: 'key-refused' | 'key-damaged' | 'key-foreign' | 'too-new' }
  | { state: 'unchecked'; error: unknown; key: Buffer | null }
  | { state: 'gone'; key: Buffer; earlier: Earlier[] };

const DATABASE = 'mac.db';
const FILES = [DATABASE, ...LOGS.map((end) => DATABASE + end)];
const COPY = /^(\d{8})-(daily|weekly|before|format)\.db$/;
const NUMBER = /^\d{8}$/;
const padded = (number: number) => String(number).padStart(8, '0');

/** One marker names every file still to move, so a stop can be finished. */
type Marker = { moves: [file: string, folder: number][]; replaces?: number };

/**
 * One folder with its own database, key and copies. Nothing in here deletes a
 * database: a file that has to make room is moved aside.
 */
export class Place {
  readonly id: string;
  readonly folder: string;
  readonly #check: string;
  readonly #layout: Layout;

  readonly #access?: () => void;
  constructor(
    folder: string,
    check: string,
    layout: Layout = PLANNER,
    access?: () => void
  ) {
    this.#access = access;
    this.folder = folder;
    this.id = basename(folder);
    this.#check = check;
    this.#layout = layout;
  }

  get #database() {
    return join(this.folder, DATABASE);
  }
  get #copies() {
    return join(this.folder, 'copies');
  }
  get #aside() {
    return join(this.folder, 'aside');
  }
  get #keyFiles() {
    return [join(this.folder, 'mac.key'), join(this.#copies, 'mac.key')];
  }

  /** A folder without this was never shown as saved to anybody. */
  hasData(): boolean {
    this.#access?.();
    return (
      isThere(this.#database) ||
      this.#copyNames().length > 0 ||
      this.#asideNumbers().length > 0
    );
  }

  /** Only for the person to tell places apart; it needs no key. */
  changed(): number {
    this.#access?.();
    return newestDate([
      ...FILES.map((name) => join(this.folder, name)),
      ...this.#copyNames().map((name) => join(this.#copies, name)),
      ...this.#asideNumbers().map((number) =>
        join(this.#folderOf(number), DATABASE)
      ),
    ]);
  }

  #copyNames() {
    return namesIn(this.#copies).filter((name) => COPY.test(name));
  }
  #asideNumbers() {
    return namesIn(this.#aside)
      .filter((name) => NUMBER.test(name))
      .filter((name) => namesIn(join(this.#aside, name)).length > 0)
      .map(Number);
  }

  /**
   * The first use. A key that is already here is never written over. `ask` comes
   * after the wait for the Keychain; if it throws, no file is made.
   */
  async create(
    keychain: Keychain,
    fill: (db: Db) => void,
    ask: () => void = () => {}
  ): Promise<{ db: Db; key: Buffer }> {
    this.#access?.();
    if (isThere(this.folder)) throw new Error('This place is not new');
    const key = newKey();
    const sealed = await sealKey(key, keychain);
    ask();
    this.#access?.();
    makeFolder(this.folder);
    makeFolder(this.#copies);
    for (const file of this.#keyFiles) writeWhole(file, sealed);
    createDatabase(this.#database, key, this.id, fill, this.#layout);
    return { db: openDatabase(this.#database, key), key };
  }

  /**
   * The first row that fits counts, from top to bottom. `ask` comes after each
   * wait for the Keychain; if it throws, no file is written or repaired.
   */
  async look(keychain: Keychain, ask: () => void = () => {}): Promise<Found> {
    this.#access?.();
    let opened: Buffer | null = null;
    try {
      this.#finishMoves();
      const [found, repair] = await this.#readKey(keychain, ask);
      this.#access?.();
      if (found.state === 'refused') return { state: 'key-refused' };
      if (found.state === 'foreign') return { state: 'key-foreign' };
      if (found.state !== 'good') return { state: 'key-damaged' };
      const { key } = found;
      opened = key;
      const there = isThere(this.#database);
      const now: Checked = there
        ? this.#checked(this.#database, key)
        : { state: 'damaged' };
      // Files of a later app stay as they are, and its key files too.
      if (now.state === 'too-new') return { state: 'too-new' };
      if (now.state === 'good') {
        repair();
        return { state: 'good', key };
      }
      const earlier = this.#earlier(key);
      // An update may open the newest one; an older one would lose changes.
      if (earlier === 'too-new') return { state: 'too-new' };
      repair();
      return { state: 'gone', key, earlier: this.#wanted(earlier, there) };
    } catch (error) {
      return { state: 'unchecked', error, key: opened };
    }
  }

  open(key: Buffer): Db {
    this.#access?.();
    const db = openDatabase(this.#database, key);
    try {
      // The check looked at a duplicate. This is the file itself.
      if (this.#layout.examine(db, this.id).state !== 'good')
        throw new Error('The database changed after the check');
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /**
   * Every state to go back to, the newest first. The person asked for them, so
   * a file that can't be read now does not hide the others.
   */
  earlier(key: Buffer): Earlier[] {
    this.#access?.();
    const found = this.#earlier(key, true);
    return found === 'too-new' ? [] : found;
  }

  /**
   * Makes a copy, checks it and only then lets an old one go. Returns false
   * for a database without entries: it must never push out one with entries.
   * Before a new format it is copied all the same. Those copies push out none,
   * and without it nothing would be left that an older app can open.
   */
  copy(db: Db, key: Buffer, kind: CopyKind): boolean {
    this.#access?.();
    const now = this.#layout.examine(db, this.id);
    if (now.state !== 'good') throw new Error('The database is damaged');
    if (now.entries === 0 && kind !== 'format') return false;
    const number = this.#nextNumber(db);
    makeFolder(this.#copies);
    const partial = join(this.#copies, 'copy.partial');
    for (const end of ['', '-journal', ...LOGS]) remove(partial + end);
    // SQLite writes into an empty file, so nobody else can ever read it.
    writeWhole(partial, '');
    db.prepare('VACUUM INTO ?').run(partial);
    flush(partial);
    const copied = this.#checked(partial, key);
    if (
      copied.state !== 'good' ||
      copied.entries !== now.entries ||
      copied.changed !== now.changed
    ) {
      remove(partial);
      throw new Error('The copy is not complete');
    }
    moveNew(partial, join(this.#copies, `${padded(number)}-${kind}.db`));
    flush(this.#copies);
    setMeta(db, 'copies', number);
    const old = this.#copyNames().filter(
      (name) => COPY.exec(name)?.[2] === kind
    );
    const most = { ...KEPT, ...this.#layout.kept }[kind];
    for (const name of old.slice(0, -most)) remove(join(this.#copies, name));
    return true;
  }

  /**
   * Puts a duplicate of an earlier state in place. What is there now moves
   * aside. Pass the open database, or null if it can't be opened.
   */
  goBack(to: Earlier, key: Buffer, db: Db | null): void {
    this.#access?.();
    const source = this.#pathOf(to);
    if (!source) throw new Error('This copy is gone');
    const ready = join(this.folder, 'back.partial');
    remove(ready);
    // Checked and complete before anything moves.
    const state = checkFile(
      source,
      key,
      this.id,
      this.#check,
      (whole) => moveNew(whole, ready),
      this.#layout
    );
    if (state.state !== 'good') throw new Error('This copy is damaged');
    flush(ready);
    flush(this.folder);
    // Only now, because it may push out the very copy that was chosen.
    if (db) {
      this.copy(db, key, 'before');
      db.close();
    }
    const wish = join(this.folder, 'going-back');
    writeWhole(wish, `${to.from} ${to.number}`);
    this.#moveAside(FILES.filter((name) => isThere(join(this.folder, name))));
    if (FILES.some((name) => isThere(join(this.folder, name))))
      throw new Error('The old files are still in place');
    moveNew(ready, this.#database);
    flush(this.folder);
    remove(wish);
  }

  /** The number that decides which one is newest, whatever the clock says. */
  #nextNumber(db: Db | null): number {
    const known = [
      db ? Number(meta(db, 'copies')) || 0 : 0,
      ...this.#copyNames().map((name) => Number(name.slice(0, 8))),
      // Empty folders count too: their number is taken.
      ...namesIn(this.#aside)
        .filter((name) => NUMBER.test(name))
        .map(Number),
    ];
    return Math.max(...known) + 1;
  }

  #checked(path: string, key: Buffer): Checked {
    return checkFile(path, key, this.id, this.#check, undefined, this.#layout);
  }

  /**
   * One good key file is enough. The second answer repairs a damaged or missing
   * one from it, but not one that a later app wrote.
   */
  async #readKey(
    keychain: Keychain,
    ask: () => void
  ): Promise<[found: FoundKey, repair: () => void]> {
    const found: FoundKey[] = [];
    for (const file of this.#keyFiles) {
      found.push(await readKey(file, keychain));
      ask();
      this.#access?.();
    }
    const good = found.findIndex(({ state }) => state === 'good');
    const nothing = () => {};
    if (good >= 0) {
      const repair = () => {
        for (const [index, file] of this.#keyFiles.entries())
          if (
            /missing|damaged/.test(found[index]?.state ?? '') &&
            !isLaterKey(file)
          ) {
            makeFolder(this.#copies);
            writeWhole(file, readFileSync(this.#keyFiles[good] ?? ''));
          }
      };
      return [found[good] as FoundKey, repair];
    }
    for (const state of ['refused', 'foreign'] as const)
      if (found.some((key) => key.state === state)) return [{ state }, nothing];
    return [{ state: 'damaged' }, nothing];
  }

  #pathOf({ from, number }: Pick<Earlier, 'from' | 'number'>): string | null {
    if (from === 'aside') {
      const path = join(this.#aside, padded(number), DATABASE);
      return isThere(path) ? path : null;
    }
    const name = this.#copyNames().find(
      (copy) => Number(copy.slice(0, 8)) === number
    );
    return name ? join(this.#copies, name) : null;
  }

  /** Good ones only. "Too new" if the newest one that can be read is. */
  #earlier(key: Buffer, skip = false): Earlier[] | 'too-new' {
    const all = [
      ...this.#copyNames().map((name) => ({
        from: 'copy' as const,
        number: Number(name.slice(0, 8)),
      })),
      ...this.#asideNumbers().map((number) => ({
        from: 'aside' as const,
        number,
      })),
    ].sort((a, b) => b.number - a.number);
    const good: Earlier[] = [];
    for (const one of all) {
      const path = this.#pathOf(one);
      if (!path) continue;
      let result: Checked;
      try {
        result = this.#checked(path, key);
      } catch (error) {
        if (skip) continue;
        throw error;
      }
      if (result.state === 'too-new' && good.length === 0) return 'too-new';
      if (result.state === 'good')
        good.push({
          ...one,
          format: result.format,
          changed: result.changed,
          entries: result.entries,
        });
    }
    return good;
  }

  /**
   * If going back was interrupted, the state the person chose comes first. An
   * empty copy is no way out of damage, so only who chose it gets it here. The
   * menu shows it always.
   */
  #wanted(all: Earlier[], there: boolean): Earlier[] {
    const wish = join(this.folder, 'going-back');
    const earlier = all.filter(
      ({ from, entries }) => from === 'aside' || entries > 0
    );
    if (there || !isThere(wish)) return earlier;
    const chosen = readFileSync(wish, 'utf8');
    const first = all.filter((one) => `${one.from} ${one.number}` === chosen);
    return [...first, ...earlier.filter((one) => !first.includes(one))];
  }

  #folderOf(number: number) {
    return join(this.#aside, padded(number));
  }
  #marker(number: number) {
    return join(this.#folderOf(number), 'moving');
  }

  /** The marker is on the disk before the first file moves. */
  #moveAside(files: string[], more: Omit<Marker, 'moves'> = {}): void {
    if (files.length === 0) return;
    makeFolder(this.#aside);
    const number = this.#nextNumber(null);
    makeFolder(this.#folderOf(number));
    const marker: Marker = {
      ...more,
      moves: files.map((file) => [file, number]),
    };
    writeWhole(this.#marker(number), JSON.stringify(marker));
    this.#finish(number, marker);
  }

  #finish(number: number, { moves, replaces }: Marker): void {
    if (replaces !== undefined) remove(this.#marker(replaces));
    const from = (file: string) => join(this.folder, file);
    const to = (file: string, folder: number) =>
      join(this.#folderOf(folder), file);
    const waiting = moves.filter(([file]) => isThere(from(file)));
    if (waiting.some(([file, folder]) => isThere(to(file, folder)))) {
      this.#separate(number, moves);
      return;
    }
    for (const [file, folder] of waiting) moveNew(from(file), to(file, folder));
    for (const folder of new Set(moves.map(([, folder]) => folder)))
      flush(this.#folderOf(folder));
    flush(this.folder);
    remove(this.#marker(number));
  }

  /**
   * A file was put here by hand while a move was unfinished. Nothing is
   * overwritten. A log that is left may belong to the first database, so it
   * gets a folder of its own and is never opened together with either one.
   */
  #separate(number: number, moves: Marker['moves']): void {
    const here = FILES.filter((file) => isThere(join(this.folder, file)));
    const taken = (file: string) =>
      moves.some(
        ([name, folder]) =>
          name === file && isThere(join(this.#folderOf(folder), file))
      );
    const strays = here.filter((file) => file !== DATABASE && !taken(file));
    const rest = here.filter((file) => !strays.includes(file));
    const groups = [strays, rest].filter((group) => group.length > 0);
    const first = this.#nextNumber(null);
    const plan = groups.flatMap((group, index) =>
      group.map((file): [string, number] => [file, first + index])
    );
    for (const index of groups.keys())
      makeFolder(this.#folderOf(first + index));
    const marker: Marker = { moves: plan, replaces: number };
    writeWhole(this.#marker(first), JSON.stringify(marker));
    this.#finish(first, marker);
  }

  #finishMoves(): void {
    remove(join(this.folder, 'back.partial'));
    // From the newest: it may take the place of an older one.
    for (const name of namesIn(this.#aside).reverse()) {
      const number = Number(name);
      if (!NUMBER.test(name) || !isThere(this.#marker(number))) continue;
      this.#finish(number, this.#readMarker(number));
    }
    if (!isThere(this.#database))
      this.#moveAside(FILES.filter((file) => isThere(join(this.folder, file))));
  }

  #readMarker(number: number): Marker {
    const text = readFileSync(this.#marker(number), 'utf8');
    try {
      return JSON.parse(text) as Marker;
    } catch {
      return { moves: FILES.map((file) => [file, number]) };
    }
  }
}
