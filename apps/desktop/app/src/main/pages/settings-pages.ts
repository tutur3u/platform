import type { WebContents, WebContentsView } from 'electron';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnCalls } from './own-calls.ts';
import { NO_ENGINE, PLACE } from './own-pages.ts';
import { createPagesView, type Kind, type PagesView } from './view.ts';

export const isSettingsPlace = (place: string): boolean =>
  PLACE.test(place) && place.split('/')[1] === 'settings';

/**
 * Settings or the search box, over everything else in the window. Each has a
 * view and a session of its own, which end when it closes. What it covers goes
 * on behind it.
 */
export type OverPages = {
  /** From the click that opens it until it closes. */
  readonly isOpen: boolean;
  /** Null until there is something to see. */
  readonly view: WebContentsView | null;
  /** The same before that. It has to be in the window to draw. */
  readonly pending: WebContentsView | null;
  isMine(contents: WebContents): boolean;
  /** Goes to this place if it is open. */
  open(place: string): void;
  /** Goes back inside Settings, if there is a way back. */
  back(): void;
  focus(): void;
  /** Something on this Mac changed, so the page asks again. */
  changed(reason?: 'account' | 'changing'): void;
  /** Another project of Lumen opens now. What is typed here stays. */
  otherProject(): void;
  /** False: something is typed here, or it can not say. */
  isDone?(): Promise<boolean>;
  close(): void;
};
export type SettingsPages = OverPages;

type OverHost = {
  /** The same calls that the apps have, so only one question is open at once. */
  calls: OwnCalls;
  openLink(url: string): void;
  /** It opened, can be seen, or has closed. */
  changed(): void;
};

export const createSettingsPages = (
  host: OverHost & {
    /** This page of Settings is there now. */
    opened(place: string): void;
  }
): SettingsPages =>
  createOverPages(host, {
    kind: 'settings',
    isPlace: isSettingsPlace,
    endsAtLock: false,
  });

export const SEARCH_PLACE = '/search';
/**
 * The box holds words from every app, so the lock takes its view and its page
 * away. After it, nothing is left of what was typed or found.
 */
export const createSearchPages = (host: OverHost): OverPages =>
  createOverPages(
    { ...host, opened() {} },
    {
      kind: 'search',
      isPlace: (place) => place === SEARCH_PLACE,
      endsAtLock: true,
    }
  );

function createOverPages(
  host: OverHost & { opened(place: string): void },
  {
    kind,
    isPlace,
    endsAtLock,
  }: {
    kind: Exclude<Kind, 'apps'>;
    isPlace(place: string): boolean;
    endsAtLock: boolean;
  }
): OverPages {
  let shown: PagesView | null = null;
  let isThere = false;
  let promotion = Promise.withResolvers<boolean>();
  /** Chosen while it was loading. */
  let next: string | null = null;
  /** Something changed while it was loading. */
  let missed = false;

  const contents = () => shown?.view.webContents;
  const close = () => {
    const last = shown;
    if (!last) return;
    promotion.resolve(false);
    shown = null;
    isThere = false;
    next = null;
    missed = false;
    // The window lets go of the view before it ends.
    host.changed();
    void last.close();
  };
  let uncertain = false;
  let deferred: string | null = null;
  const changed = (reason?: 'account' | 'changing') => {
    if (kind === 'settings' && reason) {
      uncertain = reason === 'changing';
      shown?.send('pages:clear', 'account');
      if (uncertain) {
        missed = false;
        if (shown && !isThere) {
          deferred = next ?? currentPlace;
          close();
        }
        return;
      }
    }
    if (uncertain) return;
    if (!isLocked() && deferred && !shown) {
      const place = deferred;
      deferred = null;
      void start(place);
      return;
    }
    if (isLocked()) return;
    if (isThere) shown?.send('pages:change');
    else missed = shown !== null;
  };
  // A locked app answers nothing, so the page asks again once it is open.
  onLockNews(() => {
    if (!isLocked()) changed();
    else if (endsAtLock) close();
    else shown?.send('pages:clear');
  });
  const make = () => {
    const mine = createPagesView({
      kind,
      colour: '#00000000',
      bridge: NO_ENGINE,
      async own(name, value, asking) {
        if (name === 'settings.startEngine') {
          if (!isThere && !(await promotion.promise))
            return { ok: false, why: 'failed' };
          if (
            shown !== mine ||
            !isThere ||
            uncertain ||
            !asking.page.isCurrent()
          )
            return { ok: false, why: 'failed' };
        }
        return host.calls(name, value, asking);
      },
      passing: false,
      leaves: () => true,
      openLink: host.openLink,
      toOld() {},
      moved(to) {
        if (shown === mine && isThere) host.opened(to);
      },
      // It opens again with the next click, and nothing behind it is lost.
      lost() {
        if (shown === mine) close();
      },
    });
    return mine;
  };
  let currentPlace = '/settings';
  const start = async (place: string) => {
    currentPlace = place;
    promotion = Promise.withResolvers<boolean>();
    const mine = make();
    shown = mine;
    host.changed();
    const loaded = await mine.show(place);
    if (shown !== mine) return;
    if (!loaded) return close();
    await mine.drawn(kind);
    if (shown !== mine) return;
    isThere = true;
    promotion.resolve(next === null || next === place);
    host.opened(place);
    if (next !== null) mine.send('pages:go', next);
    next = null;
    if (missed && !isLocked()) mine.send('pages:change');
    missed = false;
    host.changed();
  };

  return {
    get isOpen() {
      return shown !== null;
    },
    get view() {
      return isThere ? (shown?.view ?? null) : null;
    },
    get pending() {
      return isThere ? null : (shown?.view ?? null);
    },
    isMine: (one) => one === contents(),
    open(place) {
      if (!isPlace(place) || (endsAtLock && isLocked())) return;
      if (uncertain && !shown) {
        deferred = place;
        return;
      }
      if (!shown) void start(place);
      else if (isThere) shown.send('pages:go', place);
      else next = place;
    },
    back() {
      if (isThere) shown?.back();
    },
    focus() {
      const page = contents();
      if (page && !page.isDestroyed()) page.focus();
    },
    changed,
    otherProject() {
      shown?.forgetProject();
      changed();
    },
    isDone: async () => !shown || (isThere && shown.save(true)),
    close() {
      deferred = null;
      close();
    },
  };
}
