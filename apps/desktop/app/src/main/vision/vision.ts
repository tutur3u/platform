import type {
  VisionEarlier,
  VisionState,
  VisionTrouble,
} from '../../shared/vision/calls.ts';
import { type Db, setMeta } from '../this-mac/database.ts';
import type { Refusal } from '../this-mac/gate.ts';
import { guardedStore } from '../this-mac/guarded-store.ts';
import type { Keychain } from '../this-mac/keys.ts';
import type { Earlier, Place } from '../this-mac/place.ts';
import { Places } from '../this-mac/places.ts';
import { VISION } from './layout.ts';
import { VisionStore } from './store.ts';

export type VisionOptions = {
  /** The folder of the boards. Nothing else is in it. */
  root: string;
  keychain: Keychain;
  now(): Date;
  /** Null if this run of the app may open what is kept here. */
  refused(): Promise<Refusal | null>;
  copyFailed(error: unknown): void;
};

type Trouble = { is: VisionTrouble; place?: Place; key?: Buffer };
/** Nothing in these can be opened again on this Mac. The files stay anyway. */
const LOST: readonly VisionTrouble[] = [
  'gone',
  'damaged',
  'key-damaged',
  'key-foreign',
];

/** Marks the file, so that no other kind of file is ever taken for it. */
const isVision = (db: Db) => setMeta(db, 'holds', 'vision');

/**
 * Throws if the page is gone or the app is locked by now. It is asked after
 * every wait, right before files change.
 */
export type Ask = () => void;

/**
 * The vision boards on this Mac: their file, its key and its copies, all made
 * and checked by the code of the planner. It looks at the disk when somebody
 * opens the app, and makes the file with the first board.
 */
export class Vision {
  readonly #options: VisionOptions;
  readonly #places: Places;
  #open: { place: Place; db: Db; store: VisionStore } | null = null;
  #trouble: Trouble | null = null;
  /** The look at the disk, running or done. Whoever asks gets the same one. */
  #looking: Promise<VisionState> | null = null;
  /**
   * Who waits for the look that is running. It goes on as long as one of them is
   * still there. Null when none is running, so nobody is remembered after it.
   */
  #askers: Ask[] | null = null;
  #refused: Promise<Refusal | null> | null = null;
  /** One change of the file at a time. */
  #turn: Promise<unknown> = Promise.resolve();
  #isOver = false;

  constructor(options: VisionOptions) {
    this.#options = options;
    this.#places = new Places(options.root, VISION);
  }

  /** After trouble, the next question looks again. */
  state(ask: Ask = () => {}): Promise<VisionState> {
    if (this.#looking) {
      this.#askers?.push(ask);
      return this.#looking;
    }
    this.#askers = [ask];
    const looking = this.#look();
    this.#looking = looking;
    void looking.then(({ is }) => {
      if (this.#looking !== looking) return;
      this.#askers = null;
      if (is !== 'ready') this.#looking = null;
    });
    return looking;
  }

  /** Null before the first board. Ask for the state first. */
  get store(): VisionStore | null {
    return this.#open?.store ?? null;
  }

  /** For a change: the first one makes the file. */
  storeToWrite(ask: Ask): Promise<VisionStore> {
    return this.#inTurn(async () => {
      const { is } = await this.state(ask);
      ask();
      if (is !== 'ready') throw new Error('The boards are not open');
      this.#open ??= await this.#make(ask);
      return this.#open.store;
    });
  }

  /** Back to an earlier state. The damaged file is moved aside, not deleted. */
  goBack(
    to: Pick<VisionEarlier, 'from' | 'number'>,
    ask: Ask
  ): Promise<VisionState> {
    return this.#inTurn(async () => {
      await this.state(ask);
      ask();
      const { is, place, key } = this.#trouble ?? {};
      if (is !== 'damaged' || !place || !key)
        throw new Error('Nothing to go back from');
      const earlier = place
        .earlier(key)
        .find(({ from, number }) => from === to.from && number === to.number);
      if (!earlier) throw new Error('This copy is gone');
      try {
        place.goBack(earlier, key, null);
      } finally {
        this.#looking = null;
      }
      return this.state(ask);
    });
  }

  /** Empty boards beside those that can't be opened. Their files stay. */
  startNew(ask: Ask): Promise<VisionState> {
    return this.#inTurn(async () => {
      const { is } = await this.state(ask);
      ask();
      if (!LOST.some((one) => one === is))
        throw new Error('These boards are not lost');
      this.#trouble = null;
      this.#looking = Promise.resolve({ is: 'ready' });
      return this.#looking;
    });
  }

  /** The app quits. It folds the log in and lets go of the file. */
  close(): void {
    this.#isOver = true;
    this.#open?.db.close();
    this.#open = null;
  }

  #inTurn<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(run);
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /**
   * Asked after each wait of a look, before it touches a file. If it throws, the
   * look ends as "unchecked", and the next question looks again.
   */
  #goOn = (): void => {
    if (this.#isOver) throw new Error('The app quits');
    const isHere = (ask: Ask) => {
      try {
        ask();
        return true;
      } catch {
        return false;
      }
    };
    if (!this.#askers?.some(isHere)) throw new Error('Nobody waits any more');
  };

  async #look(): Promise<VisionState> {
    this.#trouble = null;
    if (await (this.#refused ??= this.#options.refused()))
      return { is: 'closed' };
    try {
      this.#goOn();
      const trouble = await this.#openFound();
      if (!trouble) return { is: 'ready' };
      this.#trouble = trouble;
      const { is, earlier = [] } = trouble;
      return {
        is,
        earlier: earlier.map(({ from, number, changed, entries }) => ({
          from,
          number,
          changed,
          entries,
        })),
        mayStartNew: LOST.includes(is),
      };
    } catch {
      // The error could name a file. Nothing was changed.
      return { is: 'unchecked', earlier: [], mayStartNew: false };
    }
  }

  /** Null: it is open, or there is nothing yet. */
  async #openFound(): Promise<(Trouble & { earlier?: Earlier[] }) | null> {
    const which = this.#places.which();
    if (which.state === 'first') return null;
    if (which.state === 'gone') return { is: 'gone' };
    // Nothing says which one was in use, so it is the one changed last.
    const newest = which.state === 'ask' ? which.others[0] : undefined;
    const place =
      which.state === 'use' ? which.place : this.#places.open(newest?.id ?? '');
    const found = await place.look(this.#options.keychain, this.#goOn);
    if (found.state === 'gone') {
      const { key, earlier } = found;
      return { is: 'damaged', place, key, earlier };
    }
    if (found.state !== 'good') return { is: found.state };
    this.#goOn();
    this.#open = this.#opened(place, found.key, place.open(found.key));
    return null;
  }

  #opened(place: Place, key: Buffer, db: Db) {
    const { now, copyFailed } = this.#options;
    const store = new VisionStore(db, {
      now,
      copyFailed,
      copy: (kind) => place.copy(db, key, kind),
    });
    return { place, db, store: guardedStore(store, this.#places.checkAccess) };
  }

  async #make(ask: Ask) {
    const place = this.#places.fresh();
    const { db, key } = await place.create(
      this.#options.keychain,
      isVision,
      () => {
        if (this.#isOver) throw new Error('The app quits');
        ask();
      }
    );
    try {
      // From here on it counts as used, before anything is called "saved".
      this.#places.use(place);
      return this.#opened(place, key, db);
    } catch (error) {
      db.close();
      throw error;
    }
  }
}
