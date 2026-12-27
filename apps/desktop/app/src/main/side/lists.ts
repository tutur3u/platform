import type { AppId } from '../../shared/apps/list.ts';
import type { SideEvent, SideList } from '../../shared/side/list.ts';
import { hasMoved } from '../../shared/side/moved.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { sideEventOf, sideListOf } from './check.ts';

/** A list is taken this often at most. The newest one always arrives. */
const PAUSE_MS = 100;

/** Where the keyboard goes in the sidebar. */
export type SideFocus = 'search' | 'selected';

/** A page that can give the list. Its object is its identity. */
export type SidePage = {
  /** True: `show` and `focus` without the number of the last ask are dropped. */
  readonly isNumbered: boolean;
  ask(number: number): void;
  tell(event: SideEvent, number: number): void;
};

export type SideNow = {
  app: AppId;
  /**
   * Another one each time the app is shown anew. What was pressed in the list
   * before that has the old number, and does nothing.
   */
  number: number;
  /** Null until the page has sent it, or if it has nothing to show. */
  list: SideList | null;
  /** The page has not said yet what it shows. */
  isComing: boolean;
};

/**
 * The list that the page in front gives to the sidebar. One page owns it at a
 * time. Only the newest list is kept, in memory, and only for as long as that
 * page is in front, the app is open and the same person is there. Nothing of it
 * is ever logged.
 */
export class SideLists {
  readonly #clock: () => number;
  /** The page in front. No other one is asked, heard or told. */
  #owner: SidePage | null = null;
  #app: AppId | null = null;
  #number = 0;
  #list: SideList | null = null;
  #isComing = true;
  /** Nobody knows who is there while a sign-in changes. */
  #isUnsure = false;
  /** The newest one that came too early. */
  #next: { value: unknown } | null = null;
  #timer: NodeJS.Timeout | undefined;
  #takenAt = Number.NEGATIVE_INFINITY;
  #changed: () => void = () => {};
  #focus: (where: SideFocus) => void = () => {};

  constructor(clock = () => performance.now()) {
    this.#clock = clock;
    onLockNews(() => this.#renew());
  }

  /** The sidebar of the window that there is now. */
  listen(changed: () => void, focus: (where: SideFocus) => void): void {
    this.#changed = changed;
    this.#focus = focus;
  }

  /** Null while no app that has moved is in front. */
  get now(): SideNow | null {
    if (!this.#app) return null;
    const list = isLocked() ? null : this.#list;
    const isComing = this.#isComing;
    return { app: this.#app, number: this.#number, list, isComing };
  }

  /**
   * The app that the person sees on this page. Any app makes the page the owner,
   * also one that keeps its own list, so no list of another page stays beside
   * it. Null: the page is not in front; only the owner can give up its place.
   */
  at(page: SidePage, app: string | null): void {
    if (app === null && page !== this.#owner) return;
    const owner = app === null ? null : page;
    const next = app !== null && hasMoved(app) ? app : null;
    if (owner === this.#owner && next === this.#app) return;
    this.#owner = owner;
    this.#app = next;
    this.#renew();
  }

  /** Everything goes, and the page sends its list again if it may. */
  renew(page: SidePage): void {
    if (page === this.#owner) this.#renew();
  }

  /** The page is not there any more, such as while it loads anew. */
  gone(page: SidePage): void {
    if (page === this.#owner) this.#clear();
  }

  /** Until the sign-in has settled, no page is asked or heard. */
  signInChanging(): void {
    this.#isUnsure = true;
    this.#clear();
  }

  signInSettled(): void {
    if (!this.#isUnsure) return;
    this.#isUnsure = false;
    this.#renew();
  }

  /**
   * What a page says. `app` is the one in its address, and `number` the one of
   * the ask it answers. Only the page itself can know whether it has the
   * keyboard, so it passes on `focus` only then.
   */
  heard(
    page: SidePage,
    app: string | null,
    what: unknown,
    value: unknown,
    number?: unknown
  ): void {
    if (page !== this.#owner || app === null || app !== this.#app) return;
    if (isLocked() || this.#isUnsure) return;
    if (page.isNumbered && number !== this.#number) return;
    if (what === 'focus') {
      if (this.#list && (value === 'search' || value === 'selected'))
        this.#focus(value);
      return;
    }
    if (what !== 'show') return;
    if (value === null) {
      clearTimeout(this.#timer);
      this.#next = null;
      this.#take(null);
      return;
    }
    const wait = this.#takenAt + PAUSE_MS - this.#clock();
    const isWaiting = this.#next !== null;
    this.#next = { value };
    if (wait <= 0) this.#takeNext();
    else if (!isWaiting) this.#timer = setTimeout(() => this.#takeNext(), wait);
  }

  /** Something was done in the sidebar. False if this list doesn't offer it. */
  did(number: unknown, value: unknown): boolean {
    const { now } = this;
    if (!now?.list || number !== now.number) return false;
    const event = sideEventOf(value, now.list);
    if (event) this.#owner?.tell(event, now.number);
    return event !== null;
  }

  #renew(): void {
    this.#clear();
    if (this.#app && !isLocked() && !this.#isUnsure)
      this.#owner?.ask(this.#number);
  }

  #clear(): void {
    clearTimeout(this.#timer);
    this.#next = null;
    this.#list = null;
    this.#isComing = true;
    this.#number += 1;
    this.#changed();
  }

  #takeNext(): void {
    clearTimeout(this.#timer);
    const next = this.#next;
    this.#next = null;
    if (!next || !this.#app || isLocked()) return;
    this.#takenAt = this.#clock();
    const list = sideListOf(next.value, this.#app);
    // The last one stays. No word of the refused one may reach the log.
    if (list) this.#take(list);
    else console.warn('[side] A list of a page was refused');
  }

  #take(list: SideList | null): void {
    this.#list = list;
    this.#isComing = false;
    this.#changed();
  }
}
