import { NOTICE_VERSION, type ValSwitch } from '../../shared/val/notice.ts';
import type { KnownAnswer } from '../known-answer.ts';
import type { OwnTable } from '../pages/own-calls.ts';

/** What one person accepted, and when. */
export type Agreed = { version: string; at: string };

export type AgreementHost = {
  /** On this Mac, for one account. It holds no name. */
  known: KnownAnswer<Agreed>;
  /** Reads the file anew, to prove that a withdrawal was saved. */
  saved(person: string): Agreed | null;
  /** Stops every request, preview and key window of Val at once. */
  stop(): void;
  hasKey(person: string): boolean;
  /** True after verifying the encrypted file is gone. */
  removeKey(person: string): Promise<boolean>;
  changed(): void;
  clock?: () => Date;
};

export function readAgreed(saved: unknown): Agreed | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const { version, at } = saved as Record<string, unknown>;
  return typeof version === 'string' &&
    typeof at === 'string' &&
    Number.isFinite(Date.parse(at)) &&
    new Date(at).toISOString() === at
    ? { version, at }
    : null;
}

/**
 * Whether Val may be used at all. The agreement is the switch: there is no
 * second value that could be on without it. The key window, the list of models
 * and the engine ask `isOn` again before each step.
 */
export class ValAgreement {
  readonly #host: AgreementHost;
  readonly #clock: () => Date;
  #person: string | null = null;
  #round = 0;
  #removing = false;

  constructor(host: AgreementHost) {
    this.#host = host;
    this.#clock = host.clock ?? (() => new Date());
  }

  /** Null: nobody is signed in. What an earlier account accepted is deleted. */
  belongsTo(person: string | null): void {
    this.#host.known.of(person);
    if (person === this.#person) return;
    const previous = this.#person;
    // If deletion failed, replace the old decision before a restart can
    // restore it. The replacement never matches a notice version.
    if (previous && this.#host.saved(previous)) {
      this.#host.known.keep(previous, {
        version: '',
        at: this.#clock().toISOString(),
      });
      this.#host.known.of(null);
    }
    const hadPerson = previous !== null;
    this.#person = person;
    this.#next(hadPerson);
  }

  pause(): void {
    this.#next();
  }

  get isOn(): boolean {
    const person = this.#person;
    if (!person) return false;
    const known = this.#host.known.of(person);
    if (known?.version !== NOTICE_VERSION) return false;
    const saved = this.#host.saved(person);
    return saved?.version === NOTICE_VERSION && saved.at === known.at;
  }

  get state(): ValSwitch {
    if (this.#person === null) return { is: 'signed-out' };
    const round = this.#round;
    return this.isOn
      ? { is: 'on', round, hasKey: this.#host.hasKey(this.#person) }
      : { is: 'off', round, version: NOTICE_VERSION };
  }

  /** False if this is no longer the person or the text that was on screen. */
  accept(round: number, version: string): boolean {
    const person = this.#person;
    if (!person || this.isOn || this.#removing) return false;
    if (round !== this.#round || version !== NOTICE_VERSION) return false;
    this.#host.known.keep(person, { version, at: this.#clock().toISOString() });
    const persisted = this.isOn;
    if (!persisted) this.#host.known.of(null);
    this.#next(false);
    return persisted;
  }

  /** Val is off when this returns its promise, whatever happens to the key. */
  async withdraw(round: number): Promise<Withdrawn> {
    const person = this.#person;
    if (person === null || !this.isOn || round !== this.#round)
      return 'not-allowed';
    this.#removing = true;
    this.#host.known.of(null);
    this.#next();
    const isSaved = this.#host.saved(person) !== null;
    let gone = false;
    try {
      gone = await this.#host.removeKey(person);
    } catch {
      gone = false;
    } finally {
      this.#removing = false;
    }
    if (isSaved) return gone ? 'not-saved' : 'both-failed';
    return gone ? 'done' : 'key-left';
  }

  #next(cancel = true): void {
    this.#round += 1;
    if (cancel) this.#host.stop();
    this.#host.changed();
  }
}

/**
 * `not-saved`: off for now, but the file still says yes and would count after
 * a restart. `key-left`: off, but the key may still be on this Mac.
 */
export type Withdrawn =
  | 'both-failed'
  | 'done'
  | 'not-saved'
  | 'key-left'
  | 'not-allowed';

/** Exactly these fields, or null. */
function fields<Name extends string>(value: unknown, names: readonly Name[]) {
  if (typeof value !== 'object' || value === null) return null;
  if (
    Array.isArray(value) ||
    Object.keys(value).length !== names.length ||
    !names.every((name) => Object.hasOwn(value, name))
  )
    return null;
  return value as Record<Name, unknown>;
}

/** What the page Labs in Settings may ask for. No other page has these. */
export const agreementTable = (agreement: ValAgreement): OwnTable => ({
  names: ['val.switch', 'val.accept', 'val.withdraw'],
  afterClick: ['val.accept', 'val.withdraw'],
  async run(name, value, isCurrent) {
    if (!isCurrent()) return { ok: false, why: 'not-allowed' };
    if (name === 'val.switch') return { ok: true, value: agreement.state };
    if (name === 'val.accept') {
      const given = fields(value, ['round', 'version', 'agreed']);
      const isFine =
        given?.agreed === true &&
        typeof given.round === 'number' &&
        typeof given.version === 'string' &&
        agreement.accept(given.round, given.version);
      return isFine
        ? { ok: true, value: agreement.state }
        : { ok: false, why: 'not-allowed' };
    }
    if (name !== 'val.withdraw') return { ok: false, why: 'not-allowed' };
    const given = fields(value, ['round', 'withKey']);
    if (typeof given?.round !== 'number' || given.withKey !== true)
      return { ok: false, why: 'not-allowed' };
    const result = await agreement.withdraw(given.round);
    return result === 'not-allowed'
      ? { ok: false, why: 'not-allowed' }
      : { ok: true, value: result };
  },
});
