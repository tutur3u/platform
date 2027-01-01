import { dirname, join } from 'node:path';
import {
  type Kept,
  RECORD_APPS,
  type RecordApp,
  type RecordState,
} from '../../shared/app-records/changes.ts';
import { setMeta } from '../this-mac/database.ts';
import { isThere, makeFolder, namesIn } from '../this-mac/disk.ts';
import type { Refusal } from '../this-mac/gate.ts';
import { StorageRefused } from '../this-mac/guarded-store.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { Earlier, Place } from '../this-mac/place.ts';
import type { Places } from '../this-mac/places.ts';
import { PARTS } from './apps/list.ts';
import type { RecordPart } from './part.ts';
import { HOLDS } from './tables.ts';
import {
  type By,
  type Count,
  type Everything,
  RecordStore,
  type Where,
} from './store.ts';

export type AppRecordsOptions = {
  /** The folder of one app in "This Mac Records". Each has a file of its own. */
  places(app: RecordApp): Places;
  keychain: Keychain;
  now(): Date;
  /** Null if a store may open in this app. */
  refused(): Promise<Refusal | null>;
  /** Whose records are meant now. Never taken from a page. */
  where(): Where;
  copyFailed(error: unknown): void;
  parts?: readonly RecordPart[];
  /** Only for a test of a full file. */
  mostBytes?: number;
};

/** 'unknown': the file is there, but nobody can read it now. */
export type Counted = { is: 'nothing' | 'unknown' } | ({ is: 'known' } & Count);
type Open = { place: Place; key: Buffer; store: RecordStore };
type Look =
  | { is: 'first' | 'too-new' | 'closed' }
  | { is: 'damaged'; place: Place; key: Buffer; earlier: Earlier[] }
  | ({ is: 'open' } & Open);

const isSame = (one: Where, other: Where): boolean =>
  one.is === 'mac' || other.is === 'mac'
    ? one.is === other.is
    : one.account === other.account && one.workspace === other.workspace;

/** The records of one app: a file, a key, copies and a folder of its own. */
class RecordFile {
  readonly #options: AppRecordsOptions;
  readonly #app: RecordApp;
  readonly #places: Places;
  #looked: Look | null = null;
  /** One step at a time, so nobody makes or opens a second store. */
  #turn: Promise<unknown> = Promise.resolve();
  #isOver = false;

  constructor(options: AppRecordsOptions, app: RecordApp) {
    this.#options = options;
    this.#app = app;
    this.#places = options.places(app);
  }

  /** Throws if the storage is not the one of this app. Before each step. */
  check(): void {
    this.#places.checkAccess?.();
  }

  /** What the page of this app can do now. */
  state(): Promise<RecordState> {
    return this.#next(async () => {
      const look = await this.#look();
      if (look.is === 'damaged') return { is: 'damaged' };
      if (look.is !== 'open') return { is: look.is };
      const state = look.store.stateOf(this.#app);
      if (state === 'ready' && look.store.isWithoutCopy)
        return { is: 'ready', noCopy: true };
      return { is: state === 'none' ? 'first' : state };
    });
  }

  read(name: string, given: Record<string, unknown>): Promise<unknown> {
    const where = this.#here();
    return this.#next(async () => {
      const store = await this.#ready();
      if (store) return store.read(where(), this.#app, name, given);
      const { reads } = this.#part();
      if (!Object.hasOwn(reads, name)) throw new Error('Not a question');
      return reads[name]?.empty;
    });
  }

  /** `mayWrite` is asked directly before the change. False: nothing is saved. */
  save(
    request: unknown,
    changes: unknown,
    by: By,
    mayWrite: () => boolean
  ): Promise<Kept[]> {
    const where = this.#here();
    return this.#next(async () => {
      const ask = () => {
        this.#ask(mayWrite);
        where();
      };
      ask();
      const store = (await this.#ready()) ?? (await this.#make(ask));
      this.check();
      ask();
      return store.save(where(), this.#app, request, changes, by);
    });
  }

  /** The whole row of an entry, also what no page gets. Null: not there. */
  row(kind: string, id: string) {
    const where = this.#here();
    return this.#next(async () => {
      const store = await this.#ready();
      return store?.row(where(), this.#app, kind, id) ?? null;
    });
  }

  /**
   * All entries of a kind in every place, the trash included, and what has left
   * it. Null: nobody can tell now, so whoever keeps files beside the store
   * deletes nothing. A state that was moved aside may need other files than this
   * one, so after going back the answer is null as well.
   */
  everything(kind: string): Promise<Everything | null> {
    return this.#next(async () => {
      const look = await this.#look();
      if (look.is !== 'open') return null;
      this.check();
      const state = look.store.stateOf(this.#app);
      if (state === 'too-new') return null;
      if (namesIn(join(look.place.folder, 'aside')).length > 0) return null;
      // An open store without its tables: nothing was ever saved.
      if (state === 'none') return { rows: [], gone: [] };
      if (!this.#isUpdated(look.store)) return null;
      return look.store.everything(this.#app, kind);
    });
  }

  /**
   * The folder for the files of an app, which goes together with the store.
   * Null before anything was saved, unless a file is about to go into it: then
   * `mayWrite` says whether it may.
   */
  filesFolder(mayWrite?: () => boolean): Promise<string | null> {
    return this.#next(async () => {
      const ask = () => {
        if (mayWrite) this.#ask(mayWrite);
      };
      ask();
      const store = await this.#ready();
      if (!store && !mayWrite) return null;
      if (!store) await this.#make(ask);
      this.check();
      ask();
      const look = this.#looked;
      if (look?.is !== 'open') throw new Error('The store is not open');
      const all = join(look.place.folder, 'files');
      makeFolder(all);
      return all;
    });
  }

  /** The states to go back to, the newest first. */
  earlier(): Promise<Earlier[]> {
    return this.#next(async () => {
      const look = await this.#look();
      if (look.is === 'damaged') return look.earlier;
      if (look.is !== 'open') return [];
      this.check();
      return look.place.earlier(look.key);
    });
  }

  /** What is there now stays aside. */
  goBack(to: Earlier, mayWrite: () => boolean): Promise<void> {
    return this.#next(async () => {
      if (await this.#options.refused()) throw new Error('Not in this app');
      const look = await this.#look();
      if (look.is !== 'open' && look.is !== 'damaged')
        throw new Error('No store is open');
      this.#goOn();
      this.#ask(mayWrite);
      try {
        const store = look.is === 'open' ? look.store : null;
        // What is there now is copied first.
        store?.hideViews();
        look.place.goBack(to, look.key, store?.db ?? null);
      } finally {
        this.#letGo();
      }
    });
  }

  /** What the person is told before all of it goes. */
  count(): Promise<Counted> {
    return this.#next(async () => {
      const look = await this.#look();
      if (look.is === 'first') return { is: 'nothing' };
      if (look.is !== 'open' || look.store.stateOf(this.#app) === 'too-new')
        return { is: 'unknown' };
      this.check();
      if (!this.#isUpdated(look.store)) return { is: 'unknown' };
      return { is: 'known', ...look.store.count(this.#app) };
    });
  }

  /** The IDs of what is in the trash of the place that is open. */
  trash(): Promise<string[]> {
    const where = this.#here();
    return this.#next(async () => {
      const store = await this.#ready();
      return store?.trash(where(), this.#app) ?? [];
    });
  }

  /** These out of the trash, now and for good. The answer is how many stay. */
  deleteForGood(
    ids: readonly string[],
    mayWrite: () => boolean
  ): Promise<number> {
    const where = this.#here();
    return this.#next(async () => {
      if (await this.#options.refused()) throw new Error('Not in this app');
      const store = await this.#ready();
      if (!store) throw new Error('Nothing is here');
      this.#goOn();
      this.#ask(mayWrite);
      return store.deleteForGood(where(), this.#app, ids);
    });
  }

  /** All of this app: every place, the trash, the copies, the files, the key. */
  deleteAll(mayWrite: () => boolean): Promise<void> {
    return this.#next(async () => {
      if (await this.#options.refused()) throw new Error('Not in this app');
      this.#ask(mayWrite);
      // A deletion that is refused leaves the store open, as it was.
      this.#goOn();
      this.#letGo();
      this.#places.deleteAll();
    });
  }

  /**
   * The rest of a deletion that was cut short, also if nobody asks for this app
   * again. The person has said yes to it before. No store is opened.
   */
  finishDeleting(): Promise<void> {
    return this.#next(async () => {
      if (!isThere(`${this.#places.root}.deleting`)) return;
      if (await this.#options.refused()) return;
      this.#goOn();
      this.#places.which();
    });
  }

  /** The app ends. Nothing opens after it. */
  close(): void {
    this.#isOver = true;
    this.#letGo();
  }

  /** After each wait for the Keychain, before a file is made or repaired. */
  #goOn = (): void => {
    if (this.#isOver) throw new Error('The app ends');
    this.check();
  };

  #ask(mayWrite: () => boolean): void {
    if (!mayWrite()) throw new Error('The app was locked before this');
  }

  /**
   * The place that is open when somebody asks. What waited for its turn is
   * refused if another one is open by then: it was not meant for that one.
   */
  #here(): () => Where {
    const asked = this.#options.where();
    return () => {
      if (!isSame(asked, this.#options.where()))
        throw new Error('Another place is open now');
      return asked;
    };
  }

  #letGo(): void {
    if (this.#looked?.is === 'open') this.#looked.store.db.close();
    this.#looked = null;
  }

  #next<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(run);
    this.#turn = turn.catch(() => {});
    return turn;
  }

  #part(): RecordPart {
    const part = (this.#options.parts ?? PARTS).find(
      (one) => one.app === this.#app
    );
    if (!part) throw new Error('No part for this app');
    return part;
  }

  /** Null before the first entry. Throws if the records of this app are shut. */
  async #ready(): Promise<RecordStore | null> {
    this.#part();
    const look = await this.#look();
    if (look.is === 'first') return null;
    if (look.is !== 'open') throw new Error('The store is not open');
    this.check();
    if (look.store.stateOf(this.#app) === 'too-new') throw new Error('Too new');
    look.store.update(this.#app);
    return look.store;
  }

  /**
   * A later step of the app may have added a table, and nobody has read since.
   * False: it could not be made now, for example on a full disk. Whoever only
   * counts or deletes goes on without it.
   */
  #isUpdated(store: RecordStore): boolean {
    try {
      store.update(this.#app);
      return true;
    } catch (error) {
      if (error instanceof StorageRefused) throw error;
      return false;
    }
  }

  /** What may be over in a moment, such as a full disk, is looked at again. */
  async #look(): Promise<Look> {
    if (this.#isOver) return { is: 'closed' };
    if (this.#looked) return this.#looked;
    const { refused, keychain } = this.#options;
    if (await refused()) return { is: 'closed' };
    try {
      this.check();
      const which = this.#places.which();
      if (which.state === 'first') return { is: 'first' };
      // Several, or the one in use is gone: nothing is made in its place.
      if (which.state !== 'use') return { is: 'closed' };
      const { place } = which;
      const found = await place.look(keychain, this.#goOn);
      if (this.#isOver) return { is: 'closed' };
      if (found.state === 'good') this.#open(place, found.key);
      else if (found.state === 'gone')
        this.#looked = {
          is: 'damaged',
          place,
          key: found.key,
          earlier: found.earlier,
        };
      else if (found.state === 'too-new') this.#looked = { is: 'too-new' };
      // Asked again and again, the Keychain would show its box each time.
      else if (found.state !== 'unchecked') this.#looked = { is: 'closed' };
    } catch {
      return { is: 'closed' };
    }
    return this.#looked ?? { is: 'closed' };
  }

  #open(place: Place, key: Buffer): RecordStore {
    const db = place.open(key);
    try {
      const { now, copyFailed, mostBytes } = this.#options;
      const store = new RecordStore(db, {
        ...{ now, copyFailed, mostBytes, parts: [this.#part()] },
        copy: (kind) => place.copy(db, key, kind),
      });
      this.#looked = { is: 'open', place, key, store };
      return store;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** The first entry makes the file. */
  async #make(ask: () => void = () => {}): Promise<RecordStore> {
    this.#goOn();
    makeFolder(dirname(this.#places.root));
    const place = this.#places.fresh();
    const { db, key } = await place.create(
      this.#options.keychain,
      (made) => setMeta(made, 'holds', HOLDS),
      () => {
        this.#goOn();
        ask();
      }
    );
    db.close();
    if (this.#isOver) throw new Error('The app ends');
    this.#places.use(place);
    return this.#open(place, key);
  }
}

/** The records of the apps, beside the planner. No two share a file or a key. */
export class AppRecords {
  readonly #options: AppRecordsOptions;
  readonly #files = new Map<RecordApp, RecordFile>();
  #isOver = false;

  constructor(options: AppRecordsOptions) {
    this.#options = options;
  }

  #file(app: RecordApp): RecordFile {
    if (this.#isOver) throw new Error('The app ends');
    const known = this.#files.get(app);
    if (known) return known;
    const made = new RecordFile(this.#options, app);
    this.#files.set(app, made);
    return made;
  }

  // All async, so that a call after the end is an answer and not a crash.
  async state(app: RecordApp): Promise<RecordState> {
    return this.#file(app).state();
  }
  async read(
    app: RecordApp,
    name: string,
    given: Record<string, unknown>
  ): Promise<unknown> {
    return this.#file(app).read(name, given);
  }
  /** `mayWrite` is asked directly before the change. False: nothing is saved. */
  async save(
    app: RecordApp,
    request: unknown,
    changes: unknown,
    by: By = 'page',
    mayWrite = () => true
  ): Promise<Kept[]> {
    return this.#file(app).save(request, changes, by, mayWrite);
  }
  /** The whole row of an entry, also what no page gets. Null: not there. */
  async row(app: RecordApp, kind: string, id: string) {
    return this.#file(app).row(kind, id);
  }
  async everything(app: RecordApp, kind: string): Promise<Everything | null> {
    return this.#file(app).everything(kind);
  }
  /** With `mayWrite`, a file is about to go into it, and the folder is made. */
  async filesFolder(
    app: RecordApp,
    mayWrite?: () => boolean
  ): Promise<string | null> {
    return this.#file(app).filesFolder(mayWrite);
  }
  async earlier(app: RecordApp): Promise<Earlier[]> {
    return this.#file(app).earlier();
  }
  async goBack(
    app: RecordApp,
    to: Earlier,
    mayWrite = () => true
  ): Promise<void> {
    return this.#file(app).goBack(to, mayWrite);
  }
  async count(app: RecordApp): Promise<Counted> {
    return this.#file(app).count();
  }
  async trash(app: RecordApp): Promise<string[]> {
    return this.#file(app).trash();
  }
  async deleteForGood(
    app: RecordApp,
    ids: readonly string[],
    mayWrite = () => true
  ): Promise<number> {
    return this.#file(app).deleteForGood(ids, mayWrite);
  }
  /** Only this app. The planner and the other apps have files of their own. */
  async deleteAll(app: RecordApp, mayWrite = () => true): Promise<void> {
    return this.#file(app).deleteAll(mayWrite);
  }

  /** At the start, for every app. What fails is tried again at its next look. */
  async finishDeleting(): Promise<void> {
    const all = RECORD_APPS.map((app) => this.#file(app).finishDeleting());
    await Promise.allSettled(all);
  }

  /** The storage rule of this app, for what an app writes beside its file. */
  check(app: RecordApp): void {
    this.#file(app).check();
  }

  /** The app ends. Nothing opens after it. */
  close(): void {
    this.#isOver = true;
    for (const file of this.#files.values()) file.close();
  }
}
