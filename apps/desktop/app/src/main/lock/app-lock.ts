import type { LockSettings } from './settings.ts';
import {
  isLocked,
  lockTurn,
  setLocked,
  tellLockNews,
  whileOpen,
} from './state.ts';

/** What the lock needs of the computer. A test brings its own. */
export type LockSystem = {
  /** Touch ID or the password of the Mac. Anything but true is a no. */
  prove(what: Proof, after: number): Promise<boolean>;
  /** Milliseconds from any start; they only go up. */
  now(): number;
  /** For how long nobody has touched this computer. */
  idleSeconds(): number;
  /** Somebody listens to a call, and may not touch anything for long. */
  isInCall(): boolean;
  /** A window of the app has the keyboard. */
  isInFront(): boolean;
  /** This app is the one in front, with a window or without. */
  isActive(): boolean;
  /** Throws if it can't be kept. */
  save(settings: LockSettings): void;
};

/**
 * - `start`, `asleep`: also the screen lock of the Mac, or another person.
 * - `away`: another app is in front, for the time that was chosen.
 * - `idle`: this app is in front, but nobody is there.
 * - `asked`: "Lock Now".
 */
export type LockReason = 'start' | 'asleep' | 'away' | 'idle' | 'asked';
/** What a yes is for. The box of macOS names it, so nobody says it blindly. */
export type Proof = 'open' | 'on' | 'off' | 'later';
/** What came of a change in the settings. */
export type Outcome = 'done' | 'not-proven' | 'not-saved';

/** macOS may never answer, for example if its box was closed by a restart. */
const PROOF_LIMIT_MS = 30_000;
const MINUTE = 60_000;
/** The app has been in front for so long before it offers the lock. */
const OFFER_AFTER_MS = MINUTE;
/** In seconds: somebody is there, and is not typing at this moment. */
const PAUSE = { from: 5, to: 30 };

/** Locks the app and opens it again. All of its decisions are here. */
export class AppLock {
  readonly #system: LockSystem;
  #settings: LockSettings;
  /** Since when another app is in front. */
  #leftAt: number | null = null;
  /** The box of macOS that is open now, to unlock or for a setting. */
  #asking: { at: number } | null = null;
  /** Touch ID comes by itself once, when somebody is there to see it. */
  #comes: 'next' | 'after-leaving' | 'no' = 'no';
  #failed = false;
  /** Since when a window of this app has the keyboard, as `look` saw it. */
  #frontSince: number | null = null;

  constructor(settings: LockSettings, system: LockSystem) {
    this.#settings = settings;
    this.#system = system;
    this.lock('start');
  }

  get settings(): Readonly<LockSettings> {
    return this.#settings;
  }
  /** The last try did not open it. */
  get failed(): boolean {
    return this.#failed;
  }

  /** Also while it is locked: what was asked until now no longer counts. */
  lock(why: LockReason): void {
    if (!this.#settings.on) return;
    // Whoever is in front has just locked it, or is not there.
    this.#comes = why === 'asked' || why === 'idle' ? 'after-leaving' : 'next';
    this.#asking = null;
    this.#failed = false;
    setLocked(true);
  }

  /** Asks macOS. Only its yes, to the box of this lock, opens the app. */
  async unlock(): Promise<void> {
    if (!isLocked() || this.#isAsking()) return;
    this.#comes = 'no';
    const turn = lockTurn();
    const yes = await this.#prove('open', this.#settings.after);
    if (!isLocked() || turn !== lockTurn()) return;
    this.#failed = !yes;
    if (!yes) return tellLockNews();
    // The box may have been in front of the app.
    this.#leftAt = null;
    if (this.#settings.damaged) this.#keep({});
    setLocked(false);
  }

  /** A window of the app is in front, so somebody can see a box. */
  seen(): void {
    if (isLocked() && this.#comes === 'next' && this.#system.isInFront())
      void this.unlock();
  }

  /** Another app is in front now. */
  left(): void {
    this.#leftAt ??= this.#system.now();
    this.#frontSince = null;
    if (this.#comes === 'after-leaving') this.#comes = 'next';
    this.#lockIfAway();
  }

  /** This app is in front again. */
  came(): void {
    this.#lockIfAway();
    this.#leftAt = null;
    this.seen();
  }

  /** A box held up the app for so long, and no timer ran. */
  held(ms: number): void {
    if (!isLocked() && ms >= this.#idleLimit() * 1_000) this.lock('away');
  }

  /** Runs every few seconds. */
  look(): void {
    this.#frontSince = this.#system.isInFront()
      ? (this.#frontSince ?? this.#system.now())
      : null;
    // The news that another app came in front can get lost.
    if (this.#leftAt === null && !this.#isAsking() && !this.#system.isActive())
      return this.left();
    if (this.#leftAt !== null) return this.#lockIfAway();
    if (isLocked() || this.#isAsking() || this.#system.isInCall()) return;
    if (this.#system.idleSeconds() >= this.#idleLimit()) this.lock('idle');
  }

  /** On, off and a longer time need a proof. A shorter time does not. */
  async change(next: Partial<LockSettings>): Promise<Outcome> {
    if (isLocked()) return 'not-proven';
    const { on = this.#settings.on, after = this.#settings.after } = next;
    const needsProof = on !== this.#settings.on || after > this.#settings.after;
    if (needsProof) {
      if (this.#isAsking()) return 'not-proven';
      const what = on === this.#settings.on ? 'later' : on ? 'on' : 'off';
      if (!(await whileOpen(() => this.#prove(what, after), false)))
        return 'not-proven';
      this.#leftAt = null;
    }
    return this.#keep(next) ? 'done' : 'not-saved';
  }

  /**
   * True once in the life of this app, if nobody has turned the lock on. It
   * waits for a pause, so that no key meant for something else answers.
   */
  mayOffer(): boolean {
    const { on, offered } = this.#settings;
    if (on || offered || isLocked() || this.#frontSince === null) return false;
    const { now, isInFront, isInCall, idleSeconds } = this.#system;
    if (now() - this.#frontSince < OFFER_AFTER_MS) return false;
    if (!isInFront() || isInCall()) return false;
    const idle = idleSeconds();
    if (idle < PAUSE.from || idle > PAUSE.to) return false;
    return this.#keep({ offered: true });
  }

  #keep(next: Partial<LockSettings>): boolean {
    const { on, after, offered } = { ...this.#settings, ...next };
    try {
      this.#system.save({ on, after, offered });
    } catch {
      console.warn('[lock] The setting could not be saved');
      return false;
    }
    this.#settings = { on, after, offered };
    return true;
  }

  /** In seconds. "At once" is about leaving, not about reading a moment. */
  #idleLimit(): number {
    return Math.max(this.#settings.after, 1) * 60;
  }

  #lockIfAway(): void {
    // The box of macOS can count as another app.
    if (isLocked() || this.#leftAt === null || this.#isAsking()) return;
    const away = this.#system.now() - this.#leftAt;
    if (away >= this.#settings.after * MINUTE) this.lock('away');
  }

  #isAsking(): boolean {
    const { now } = this.#system;
    return this.#asking !== null && now() - this.#asking.at < PROOF_LIMIT_MS;
  }

  async #prove(what: Proof, after: number): Promise<boolean> {
    const mine = { at: this.#system.now() };
    this.#asking = mine;
    try {
      return (await this.#system.prove(what, after)) === true;
    } catch {
      return false;
    } finally {
      if (this.#asking === mine) this.#asking = null;
    }
  }
}
