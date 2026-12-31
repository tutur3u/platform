import { isLocked, onLockNews } from '../lock/state.ts';
import { pictureAddress } from './picture.ts';
import type { ReadAnswers } from './website.ts';

/** What the website says of the person. Only in memory, and never in a log. */
export type Person = {
  /** Empty when it isn't known. */
  name: string;
  email: string;
  /** An address that holds the picture itself. Empty without one. */
  picture: string;
};
/** What the row and its menu show. */
export type Profile = Person & {
  /** Null when it isn't known. */
  unread: number | null;
};

export const NOBODY: Person = { name: '', email: '', picture: '' };
export const NOTHING: Profile = { ...NOBODY, unread: null };
const LENGTH = 120;
const GAP_MS = 30_000;
const EVERY_MS = 5 * 60_000;
/** The name is still missing, and the sign-in has just changed. */
const SOON_MS = 2_000;

/** What may be asked now without a click. `once`: only this one time. */
export type MayAsk = 'always' | 'once' | 'nothing';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Ends a line, or turns the text around it. */
const MARKS =
  /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** One line to show, whoever wrote it. Empty if there is none. */
export const line = (value: unknown, most = LENGTH): string => {
  if (typeof value !== 'string') return '';
  // Enough of it, before anything goes over every letter.
  const text = value
    .slice(0, 4 * most)
    .normalize('NFC')
    .replace(MARKS, ' ');
  return [...text.trim()].slice(0, most).join('');
};

/** Null unless it is about this person. */
export function readPerson(
  answer: unknown,
  person: string
): { name: string; email: string; pictureAt: string | null } | null {
  if (!isRecord(answer) || answer.id !== person) return null;
  const email = line(answer.email);
  // Only these three. The rest of the answer is not looked at.
  return {
    ...{ name: line(answer.display_name) || email, email },
    pictureAt: pictureAddress(answer.avatar_url),
  };
}

/** Null: it could not be read. The signal says that nobody needs it any more. */
export type ReadPicture = (
  address: string,
  stop: AbortSignal
) => Promise<string | null>;

/** Follows the name and the picture of the person. */
export class Account {
  readonly #read: ReadAnswers;
  readonly #readPicture: ReadPicture;
  readonly #changed: () => void;
  readonly #mayAsk: () => MayAsk;
  readonly #asks: (person: string) => void;
  readonly #stopLockNews: () => void;
  readonly #timer: NodeJS.Timeout;
  #again: NodeJS.Timeout | undefined;
  #person: string | null = null;
  #profile: Person | null = null;
  #isWhole = false;
  /** Where the picture in it came from, so that each is read only once. */
  #pictureAt: string | null = null;
  /** The sign-in is changing. Until it has settled, nobody is known. */
  #isUnsure = false;
  /** The open question. What an older one brings no longer counts. */
  #round: AbortController | null = null;
  #askedAt = Number.NEGATIVE_INFINITY;
  /** How many answers in a row brought no name. */
  #missed = 0;

  constructor(host: {
    read: ReadAnswers;
    picture: ReadPicture;
    changed(): void;
    /** `nothing` while the person has chosen this Mac, with one exception. */
    mayAsk(): MayAsk;
    /** That exception: who it is, and it leaves now. */
    asks?(person: string): void;
  }) {
    this.#read = host.read;
    this.#readPicture = host.picture;
    this.#changed = host.changed;
    this.#mayAsk = host.mayAsk;
    this.#asks = host.asks ?? (() => {});
    this.#stopLockNews = onLockNews(() => {
      if (isLocked()) this.#forget();
      else void this.look();
    });
    this.#timer = setInterval(() => void this.look(), EVERY_MS);
    this.#timer.unref();
  }

  /** Null until something about this person is known, or nobody is there. */
  get profile(): Person | null {
    return this.#isUnsure ? null : this.#profile;
  }

  /** The name and the picture are both what the website says now. */
  get isWhole(): boolean {
    return !this.#isUnsure && this.#isWhole;
  }

  /** Somebody is signed in, and it is known who. */
  get isKnown(): boolean {
    return this.#person !== null;
  }

  /** The sign-in is changing, so nothing may be shown of whoever it was. */
  unsure(): void {
    this.#stop();
    this.#isUnsure = true;
    this.#changed();
  }

  /** Null: nobody is signed in, or nobody can say who. */
  belongsTo(person: string | null): void {
    this.#stop();
    if (person !== this.#person) this.#forget();
    this.#person = person;
    this.#isUnsure = false;
    if (!person) return;
    // The question may have ended with the change, and nothing is known yet.
    const wait = this.#askedAt + GAP_MS - performance.now();
    this.#lookIn(Math.max(0, wait));
  }

  /** Beyond `EVERY_MS` the timer for all asks anyway. */
  #lookIn(wait: number): void {
    clearTimeout(this.#again);
    if (wait > EVERY_MS) return;
    this.#again = setTimeout(() => {
      // It can come a moment early, when `look` would still refuse.
      const left = this.#askedAt + GAP_MS - performance.now();
      if (left > 0) this.#lookIn(left);
      else void this.look();
    }, wait);
    this.#again.unref();
  }

  /**
   * Asks again, unless that was only just done. `byHand`: the person has just
   * opened the menu, which may ask from this Mac too.
   */
  async look(byHand = false): Promise<void> {
    const may = byHand ? 'always' : this.#mayAsk();
    const isOnce = may === 'once';
    if (may === 'nothing') return;
    const person = this.#person;
    if (!person || this.#isUnsure || isLocked()) return;
    if (this.#round) return;
    if (performance.now() - this.#askedAt < GAP_MS) return;
    this.#askedAt = performance.now();
    const round = new AbortController();
    this.#round = round;
    let hasLeft = false;
    const leaves = () => {
      hasLeft = true;
      this.#asks(person);
    };
    const answers = await this.#read(
      round.signal,
      isOnce ? leaves : null
    ).catch(() => null);
    if (round.signal.aborted) return;
    // A sign-in that has run out asks nothing, so the one question is still due.
    if (isOnce && !hasLeft) return void (this.#round = null);
    const mine = answers?.person === person ? answers : null;
    const who = readPerson(mine?.about, person);
    const { name, email } = who ?? this.#profile ?? NOBODY;
    this.#set({ ...(this.#profile ?? NOBODY), name, email });
    this.#missed = name ? 0 : this.#missed + 1;
    if (!name) this.#lookIn(GAP_MS * 2 ** (this.#missed - 1));
    // The name does not wait for the picture.
    if (who) await this.#follow(who.pictureAt, round.signal);
    if (round.signal.aborted) return;
    this.#round = null;
    // A picture that could not be read may still be the one from before.
    if (!who || who.pictureAt !== this.#pictureAt || this.#isWhole) return;
    this.#isWhole = true;
    this.#changed();
  }

  async #follow(address: string | null, stop: AbortSignal): Promise<void> {
    if (address === this.#pictureAt) return;
    const picture =
      address && (await this.#readPicture(address, stop).catch(() => null));
    if (stop.aborted) return;
    // Until then the one from before stays, here and wherever it is kept.
    if (address && !picture) this.#isWhole = false;
    // One that could not be read is asked for again the next time.
    this.#pictureAt = picture ? address : null;
    this.#set({ ...(this.#profile ?? NOBODY), picture: picture ?? '' });
  }

  close(): void {
    this.#stop();
    this.#person = null;
    this.#profile = null;
    clearInterval(this.#timer);
    clearTimeout(this.#again);
    this.#stopLockNews();
  }

  /**
   * An answer that is still on its way no longer counts. One without a name may
   * have been due to the sign-in of before, so it is not waited for long.
   */
  #stop(): void {
    const soon = performance.now() - GAP_MS + SOON_MS;
    if (!this.#profile?.name) this.#askedAt = Math.min(this.#askedAt, soon);
    this.#round?.abort();
    this.#round = null;
  }

  /** Nothing of this person is left, and the next question may come at once. */
  #forget(): void {
    this.#stop();
    clearTimeout(this.#again);
    this.#askedAt = Number.NEGATIVE_INFINITY;
    this.#missed = 0;
    this.#pictureAt = null;
    this.#isWhole = false;
    this.#set(null);
  }

  #set(next: Person | null): void {
    if (next === this.#profile) return;
    this.#profile = next;
    this.#changed();
  }
}
