import { type Db, memoryDatabase, meta, setMeta } from './database.ts';
import { exportText } from './export.ts';
import { NotAllowed } from './fields.ts';
import { guardedStore } from './guarded-store.ts';
import type { Refusal } from './gate.ts';
import {
  bringsNewKind,
  type Choices,
  type Counts,
  countImport,
  type Incoming,
  importFile,
  readExport,
} from './import.ts';
import type { Keychain } from './keys.ts';
import { BadFile, StoreFull } from './leaf.ts';
import type { Earlier, Place } from './place.ts';
import type { OtherPlace, Places } from './places.ts';
import { firstLists, Store, type StoreOptions } from './store.ts';

/** What the person sees. Everything but "ready" is a page of its own. */
export type Situation =
  /** The screens work. The place itself may not exist before the first entry. */
  | { is: 'ready' }
  | { is: 'closed'; why: Refusal }
  | {
      is: 'which' | 'gone' | 'key-refused' | 'key-damaged' | 'key-foreign';
      others: OtherPlace[];
    }
  | { is: 'too-new' | 'unchecked'; others: OtherPlace[] }
  | { is: 'damaged'; earlier: Earlier[]; others: OtherPlace[] };

export type ThisMacOptions = {
  places: Places;
  keychain: Keychain;
  now(): Date;
  names: StoreOptions['names'];
  /** Null if the store may open in this app. */
  refused(): Promise<Refusal | null>;
  copyFailed(error: unknown): void;
  /** The place is about to go, and once more when it is gone. */
  letGo?(): void;
};

export type Setting = 'exported_at' | 'remind' | 'closed_notes';
type Open = { db: Db; place: Place; key: Buffer; raw: Store; store: Store };

/** The one open place of this app, and what to do if there is none. */
export class ThisMac {
  readonly #options: ThisMacOptions;
  #open: Open | null = null;
  /** The look at the disk, running or done. Whoever asks gets the same one. */
  #looking: Promise<Situation> | null = null;
  #isKnown = false;
  /** This run of the app is judged once. Nothing it does later changes that. */
  #refused: Promise<Refusal | null> | null = null;
  /** The place in use, when its key is good but its database did not open. */
  #stuck: { place: Place; key: Buffer } | null = null;
  /** The last change of place. The next one waits until it is done. */
  #turn: Promise<unknown> = Promise.resolve();
  /** How often the files were let go. */
  #closings = 0;
  #others: OtherPlace[] = [];
  #older: number | null = null;

  /** Use this channel's planner provider for both Homes. Dev has its own key. */
  get layoutKeys(): Keychain {
    return this.#options.keychain;
  }

  constructor(options: ThisMacOptions) {
    this.#options = options;
  }

  /**
   * Looks once. A second look beside the first would find the database locked
   * by the first one, and call it unreadable.
   */
  async situation(): Promise<Situation> {
    const found = await (this.#looking ??= this.#look());
    if (found.is !== 'closed' && !this.#allowed())
      return { is: 'closed', why: 'signature' };
    this.#isKnown = true;
    return found;
  }

  #allowed(): boolean {
    try {
      this.#options.places.checkAccess?.();
      return true;
    } catch {
      return false;
    }
  }

  get isKnown(): boolean {
    return this.#isKnown;
  }

  /** Null before the first entry, and while a message page is showing. */
  get store(): Store | null {
    return this.#open && this.#allowed() ? this.#open.store : null;
  }

  /** The other places on this Mac, as they were when this one opened. */
  others(): OtherPlace[] {
    return this.#allowed() ? this.#others : [];
  }

  /** The folder that holds all places. */
  get root(): string {
    return this.#options.places.root;
  }

  /** Every place on this Mac that can be opened, as they are now. */
  planners(): OtherPlace[] {
    return this.#options.places.withData();
  }

  /** When this place was last changed before it opened, if another is newer. */
  get older(): number | null {
    return this.#allowed() ? this.#older : null;
  }

  /** The place that is open now, by the last change of an entry in it. */
  current(): OtherPlace | null {
    if (!this.store || !this.#open) return null;
    const { place, store } = this.#open;
    return { id: place.id, changed: store.lastChange() ?? place.changed() };
  }

  /** Small things to remember with the place, such as the last export. */
  setting(name: Setting): string | null {
    const store = this.store;
    return store ? meta(store.db, name) : null;
  }
  setSetting(name: Setting, value: string | number): void {
    if (this.#open) setMeta(this.#open.store.db, name, value);
  }

  /** For a change: the first one makes the place. */
  storeToWrite(): Promise<Store> {
    return this.#change(async () => {
      if ((await this.situation()).is !== 'ready')
        throw new Error('The store is not open');
      if (!this.#open) this.#open = await this.#make();
      this.#options.places.checkAccess?.();
      return this.#open.store;
    });
  }

  /** Another place, beside this one. Nothing is moved or deleted. */
  openOther(id: string): Promise<Situation> {
    return this.#leave(() => {
      const place = this.#options.places.open(id);
      this.close();
      this.#options.places.use(place);
      return this.situation();
    });
  }

  /** A new place. It exists from its first entry on, so a look costs nothing. */
  startNew(): Promise<Situation> {
    return this.#leave(() => {
      this.close();
      this.#others = this.#options.places.withData();
      return this.#ready();
    });
  }

  /**
   * The copies and files aside of the place in use, the newest first. Null if
   * there is a place whose copies can't be seen now.
   */
  async earlier(): Promise<Earlier[] | null> {
    const { is } = await this.situation();
    if (is === 'closed') return null;
    const { place, key } = this.#open ?? this.#stuck ?? {};
    if (place && key) return place.earlier(key);
    return ['ready', 'which', 'gone'].includes(is) ? [] : null;
  }

  goBack(to: Earlier): Promise<Situation> {
    return this.#leave(() => {
      const from = this.#open ?? this.#stuck;
      if (!from) throw new Error('No place is open');
      try {
        from.place.goBack(to, from.key, this.#open?.store.db ?? null);
      } finally {
        // Also after a failure: the next look decides what is there now.
        this.close();
      }
      return this.situation();
    });
  }

  exportText(): string {
    if (!this.#open) throw new Error('Nothing to export');
    return exportText(this.#open.store.db, this.#options.now());
  }

  /** Counting for a place that does not exist yet leaves nothing behind. */
  countImport(file: Incoming, choices: Choices): Counts {
    if (this.#open) {
      this.#options.places.checkAccess?.();
      return countImport(this.#open.raw, file, choices);
    }
    const db = memoryDatabase();
    try {
      return countImport(this.#firstStore(db), file, choices);
    } finally {
      db.close();
    }
  }

  /**
   * Throws if the file is bad. False: it is whole, but too large for a new
   * place, which begins with two lists of its own.
   */
  canImport = (path: string): boolean => {
    const db = memoryDatabase();
    try {
      const all = { broughtBack: true, copies: true };
      // Not only counted: the room is checked when all of it is in.
      importFile(this.#firstStore(db), readExport(path), all, () => {});
      return true;
    } catch (error) {
      if (error instanceof StoreFull) return false;
      if (error instanceof BadFile && error.why === 'too-large') return false;
      // The file is written, so it is no question of the disk.
      if (error instanceof NotAllowed)
        throw new BadFile('damaged', error.message);
      throw error;
    } finally {
      db.close();
    }
  };

  /** Into the open place, or into a new one if none is open. */
  import(file: Incoming, choices: Choices): Promise<Counts> {
    return this.#change(() => {
      if (!this.#open) return this.#importNew(file, choices);
      this.#options.places.checkAccess?.();
      const { place, key, raw: store } = this.#open;
      return importFile(store, file, choices, () => {
        const isNew = bringsNewKind(store, file);
        place.copy(store.db, key, isNew ? 'format' : 'before');
      });
    });
  }

  /**
   * Into a new place. It holds the whole import before it exists for anybody,
   * so a failure leaves the place in use as it was, and no empty one beside it.
   */
  importNew(file: Incoming, choices: Choices): Promise<Counts> {
    return this.#leave(() => this.#importNew(file, choices));
  }
  async #importNew(file: Incoming, choices: Choices): Promise<Counts> {
    let counts: Counts | null = null;
    const made = await this.#make((db) => {
      counts = importFile(this.#firstStore(db), file, choices, () => {});
    });
    this.close();
    this.#open = made;
    this.#others = this.planners().filter(({ id }) => id !== made.place.id);
    void this.#ready();
    return counts as unknown as Counts;
  }

  deleteAll(): Promise<Situation> {
    return this.#leave(() => {
      this.close();
      this.#options.places.deleteAll();
      return this.situation();
    });
  }

  /** Whoever shows something of the place hears of it before the wait. */
  #leave<T>(run: () => T | Promise<T>): Promise<T> {
    this.#options.letGo?.();
    return this.#change(run);
  }

  /** Folds the log in and lets go of the files. */
  close(): void {
    this.#open?.db.close();
    this.#open = null;
    this.#stuck = null;
    this.#looking = null;
    this.#isKnown = false;
    this.#closings++;
    this.#options.letGo?.();
  }

  /**
   * One change of place at a time, and only once the look is done. So neither
   * can undo what the other has found or opened.
   */
  #change<T>(run: () => T | Promise<T>): Promise<T> {
    const turn = this.#turn.then(async () => {
      if ((await this.situation()).is === 'closed')
        throw new Error('Not in this app');
      return run();
    });
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /** The screens can work, and there is nothing to look for. */
  #ready(): Promise<Situation> {
    this.#older = null;
    this.#looking = Promise.resolve({ is: 'ready' });
    return this.situation();
  }

  async #look(): Promise<Situation> {
    const { places, refused, keychain } = this.#options;
    const closings = this.#closings;
    const why = await (this.#refused ??= refused());
    if (why) return { is: 'closed', why };
    let place: Place;
    try {
      const which = places.which();
      this.#others = 'others' in which ? which.others : [];
      if (which.state === 'first') return { is: 'ready' };
      if (which.state !== 'use')
        return {
          is: which.state === 'ask' ? 'which' : 'gone',
          others: which.others,
        };
      place = which.place;
      const changed = place.changed();
      const newer = (this.#others[0]?.changed ?? 0) > changed;
      this.#older = newer ? changed : null;
    } catch {
      return { is: 'unchecked', others: [] };
    }
    const others = this.#others;
    const found = await place.look(keychain);
    // The app is quitting. Nobody would close what opens now.
    if (closings !== this.#closings) return { is: 'unchecked', others };
    if (found.state === 'gone') {
      this.#stuck = { place, key: found.key };
      return { is: 'damaged', earlier: found.earlier, others };
    }
    // The page offers no copy then, but the menu still does.
    if (found.state === 'unchecked' && found.key)
      this.#stuck = { place, key: found.key };
    if (found.state !== 'good') return { is: found.state, others };
    let db: Db | null = null;
    try {
      db = place.open(found.key);
      this.#open = this.#opened(place, found.key, db);
      return { is: 'ready' };
    } catch {
      // Left open, it would keep its lock, and later remove the log of the
      // file that has taken its place.
      db?.close();
      this.#stuck = { place, key: found.key };
      return { is: 'unchecked', others };
    }
  }

  #opened(place: Place, key: Buffer, db: Db): Open {
    const { now, names, copyFailed } = this.#options;
    const copy: StoreOptions['copy'] = (kind) => place.copy(db, key, kind);
    const raw = new Store(db, { now, names, copy, copyFailed });
    return {
      place,
      key,
      db,
      raw,
      store: guardedStore(raw, this.#options.places.checkAccess),
    };
  }

  /** A place without copies, with the first lists in it. */
  #firstStore(db: Db): Store {
    const { now, names, copyFailed } = this.#options;
    firstLists(db, { now, names });
    return new Store(db, { now, names, copy: () => false, copyFailed });
  }

  async #make(
    fill: (db: Db) => void = (db) => void this.#firstStore(db)
  ): Promise<Open> {
    const { places, keychain } = this.#options;
    const place = places.fresh();
    const { db, key } = await place.create(keychain, fill);
    try {
      // From here on it counts as used, before anything is called "saved".
      places.use(place);
      return this.#opened(place, key, db);
    } catch (error) {
      db.close();
      throw error;
    }
  }
}
