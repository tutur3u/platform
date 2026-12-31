import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAppId, isOnlineHere, isOnlyHere } from '../shared/apps/list.ts';
import { barAddress, isWebItem } from './app-bar.ts';
import { hasLocalHabits } from './habits/table.ts';
import type { ThisMac } from './this-mac/this-mac.ts';
import { decideNavigation } from './url-policy.ts';

/** Where the apps open: on this Mac, or in the account. */
export type Chosen = 'mac' | 'account';

const read = (path: string): Chosen | null => {
  try {
    const { place } = JSON.parse(readFileSync(path, 'utf8'));
    return place === 'mac' || place === 'account' ? place : null;
  } catch {
    // The first start with it, or a damaged file.
    return null;
  }
};

/**
 * The place that the person has chosen. It stays through a visit to an app of
 * the website, a sign-out and a restart, until they choose another one. Only a
 * sign-in may change it: see `afterSignIn`. The file holds this one word, and
 * nothing about an account.
 */
export class ChosenPlace {
  readonly #path: string | null;
  readonly #hasMore: () => boolean;
  #place: Chosen | null;
  /** What the file says. The place of this run may be another one. */
  #saved: Chosen | null;

  /**
   * Without a path it lasts until the end. `hasMore`: something is on this Mac
   * that the planner doesn't hold.
   */
  constructor(path: string | null, hasMore: () => boolean = () => false) {
    this.#path = path;
    this.#hasMore = hasMore;
    this.#saved = path === null ? null : read(path);
    this.#place = this.#saved;
  }

  /** Null: nobody has chosen, and the app has not looked yet. */
  get now(): Chosen | null {
    return this.#place;
  }

  choose(place: Chosen): void {
    this.#place = place;
    if (this.#path === null || place === this.#saved) return;
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      writeFileSync(next, JSON.stringify({ place }), { mode: 0o600 });
      renameSync(next, this.#path);
      this.#saved = place;
    } catch {
      console.warn('[place] The chosen place could not be saved');
    }
  }

  /** Until the app ends. The next start goes by what was saved. */
  forNow(place: Chosen): void {
    this.#place = place;
  }

  /**
   * Somebody signs in after a time without an account. What they made in that
   * time is on this Mac, so they stay here. With nothing here they are in their
   * account, unless they had chosen this Mac. Nobody chooses anything by that,
   * so it isn't saved. `isRead`: it is known who that is.
   */
  afterSignIn(mac: ThisMac, isRead: boolean): void {
    if (this.#place !== 'mac' && this.#isEmpty(mac))
      return this.forNow('account');
    if (isRead) this.choose('mac');
    else this.forNow('mac');
  }

  /** Nothing is on this Mac. False if that can't be read now. */
  #isEmpty(mac: ThisMac): boolean {
    if (this.#hasMore()) return false;
    try {
      const { store } = mac;
      if (!store) return mac.planners().length === 0;
      return store.used().entries === 0 && mac.others().length === 0;
    } catch {
      return false;
    }
  }

  /**
   * For somebody with an account who has never chosen: this Mac if something is
   * on it, so that nobody has to look for it. True if that is known at once.
   */
  isEasy(mac: Pick<ThisMac, 'root'>): boolean {
    if (this.#place !== null) return true;
    if (this.#hasMore()) this.choose('mac');
    // No planner was ever made here.
    else if (!existsSync(mac.root)) this.forNow('account');
    return this.#place !== null;
  }

  /** The same when only the planner can say it. It never fails. */
  async look(mac: ThisMac): Promise<void> {
    const isReady = await mac.situation().then(
      ({ is }) => is === 'ready',
      () => false
    );
    if (this.#place !== null) return;
    try {
      const entries = mac.store?.used().entries ?? 0;
      const holds = entries > 0 || mac.others().length > 0;
      if (isReady) return this.choose(holds ? 'mac' : 'account');
    } catch {
      // It can't be read now.
    }
    // The next start looks again.
    this.forNow('account');
  }
}

/** The one of this app. It counts what the planner doesn't hold, too. */
export const openChosen = (folder: string): ChosenPlace =>
  new ChosenPlace(
    join(folder, 'place.json'),
    () => hasLocalHabits(folder) || existsSync(join(folder, 'Vision Board'))
  );

/**
 * The way back after a sign-in. Whoever only wanted to sign in returns to the
 * page they had. The website may still ask for a code or a name, so that waits
 * until its page is a real one.
 */
export class WayBack {
  /** Undefined: nobody is on the way. Null: to the screens of this Mac. */
  #to: string | null | undefined;
  /** The own page that a click on "Sign in" has just left. */
  #left: string | null = null;

  /** An app was opened. `page`: the own page before it, if it was a sign-in. */
  leaves(page: string | null): void {
    this.#left = page;
  }

  /** The sign-in begins. For one app it leads to that app, and not back. */
  begins(isForApp: boolean, page: string | null): void {
    this.#to = isForApp ? undefined : (page ?? this.#left);
  }

  /** The person went elsewhere by themselves. */
  ends(): void {
    this.#to = undefined;
  }

  get isOn(): boolean {
    return this.#to !== undefined;
  }

  /** Where to, once. */
  take(): string | null {
    const to = this.#to ?? null;
    this.#to = undefined;
    return to;
  }
}

/**
 * The address of the same app in the account. Null: it has none in here.
 * `isPlaced`: our page of this app shows the workspaces, too.
 */
export function sameOnline(
  app: string | null,
  workspace: string | null,
  isPlaced = false
): string | null {
  if (!isAppId(app) || !isWebItem(app)) return null;
  if (!isPlaced && (isOnlyHere(app) || isOnlineHere(app))) return null;
  const address = barAddress(app, workspace);
  return decideNavigation(address).action === 'allow' ? address : null;
}
