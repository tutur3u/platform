import { isRecordApp } from '../../shared/app-records/changes.ts';
import type { AppsCall, AppsState } from '../../shared/apps/calls.ts';
import {
  type AppId,
  isAppId,
  needsOwnPage,
  isOnlyHere,
  isPartId,
  needsOf,
  type OpenId,
} from '../../shared/apps/list.ts';
import {
  isAvailable,
  isHidden,
  opensMira,
} from '../../shared/apps/native-availability.ts';
import type { Side } from '../../shared/apps/pins.ts';
import { appAddress, shopAddress } from './address.ts';
import type { PinFile } from './pin-file.ts';

/** What the window does for the Apps page. Only this side makes an address. */
export type AppsWindow = {
  /** Null until the sign-in is known. */
  isSignedIn(): boolean | null;
  /** The person has chosen this Mac in the sidebar, or has no account. */
  isHere(): boolean;
  appInFront(): AppId | null;
  /** Tasks or events are on this Mac, or the planner can't be read. */
  hasOwn(): boolean;
  /** The apps with a page of their own here. */
  own(): readonly AppId[];
  /** Those that open in the account now, with entries on this Mac too. */
  kept(): readonly AppId[];
  /** Offline mode is on, so nothing may load from the website. */
  isOffline(): boolean;
  /** The workspace whose apps open. */
  workspace(): string | null;
  /**
   * Lumen, or the own page of an app, signed in or not. With an `entry` its page
   * opens that one, once what is open there is saved.
   */
  showApps(): void;
  showHere(app: AppId, entry?: string): void;
  openWeb(address: string): void;
  /** Shows this shop, also if another one is open. */
  openShop(address: string): void;
  /** The page of the app that asks to sign in. Nothing is loaded for it. */
  askToSignIn(app: OpenId): void;
  /** Starts the sign-in. It goes on to this address, or to Home. */
  signIn(address: string | null): void;
};

export class AppsRefused extends Error {}

const CHANGES_A_SECOND = 40;

/** Exactly these fields, or the call is refused. */
function shaped(value: unknown, names: readonly string[]) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new AppsRefused();
  if (Object.keys(value).sort().join() !== [...names].sort().join())
    throw new AppsRefused();
  return value as Record<string, unknown>;
}

function appOf(value: unknown): AppId {
  if (!isAppId(value) || !isAvailable(value)) throw new AppsRefused();
  return value;
}

function openOf(value: unknown) {
  if ((!isAppId(value) && !isPartId(value)) || !isAvailable(value))
    throw new AppsRefused();
  return value;
}

const FIELDS: Record<AppsCall, readonly string[]> = {
  state: [],
  open: ['app'],
  openHere: ['app'],
  openShop: ['shop'],
  onlineTasks: [],
  onlineTrack: [],
  signIn: ['app'],
  pin: ['app', 'on'],
  move: ['app', 'place'],
};

export const isAppsCall = (name: unknown): name is AppsCall =>
  typeof name === 'string' && Object.hasOwn(FIELDS, name);

/** Opens an app from the bar, the menu or a page, the same way everywhere. */
export function openAppIn(window: AppsWindow, app: OpenId): void {
  if (isAppId(app) && needsOwnPage(app)) {
    if (window.isSignedIn() === null || !window.own().includes(app))
      throw new AppsRefused();
    return window.showHere(app);
  }
  if (opensMira(app)) {
    if (window.isSignedIn() === null || !window.own().includes('lumen'))
      throw new AppsRefused();
    return window.showHere('lumen');
  }
  const signedIn = window.isSignedIn();
  if (signedIn === null) throw new AppsRefused();
  if (isHidden(app)) {
    if (window.isOffline()) throw new AppsRefused();
    return window.showApps();
  }
  const needs = isPartId(app) ? 'account' : needsOf(app);
  if (isAppId(app)) {
    const hasPage = window.own().includes(app);
    if (window.isHere() && (needs === 'mac' || (signedIn && hasPage)))
      return window.showHere(app);
    // Without an account too, from the bar as from the Apps page.
    if (window.isHere() && hasPage && isRecordApp(app))
      return window.showHere(app);
    if (hasPage && isOnlyHere(app)) return window.showHere(app);
  }
  if (window.isOffline()) throw new AppsRefused();
  if (!signedIn && needs === 'account') return window.askToSignIn(app);
  window.openWeb(appAddress(app, signedIn ? window.workspace() : null));
}

/** Answers the calls of the page. Everything it sends is checked here. */
export function createAppsCalls(window: AppsWindow, pins: PinFile) {
  const visiblePin = (app: AppId) =>
    isAvailable(app) &&
    ((app !== 'lumen' && !needsOwnPage(app)) || window.own().includes(app));
  const side = (): Side => {
    if (window.isSignedIn() === null) throw new AppsRefused();
    // The apps that the sidebar shows now, and not those of the other place.
    return window.isHere() ? 'out' : 'in';
  };
  const pinId = (value: unknown) => {
    const app = appOf(value);
    if (!visiblePin(app)) throw new AppsRefused();
    return app;
  };
  /** Each change writes a small file. A key held down stays below this. */
  let changes = 0;
  let since = 0;
  const change = (run: () => void) => {
    const now = Date.now();
    if (Math.abs(now - since) >= 1_000) {
      since = now;
      changes = 0;
    }
    changes += 1;
    if (changes > CHANGES_A_SECOND) throw new AppsRefused();
    run();
  };
  const pinned = (app: AppId, on: boolean) => {
    change(() => pins.pin(side(), app, on));
    return null;
  };
  const moved = (app: AppId, place: number) => {
    change(() => {
      // The page counts visible pins. Translate back to the saved order
      // without dropping hidden pins or writing for a no-op.
      const where = side();
      const saved = pins.list(where);
      const visible = saved.filter(visiblePin);
      const target = visible[Math.min(place, visible.length - 1)];
      if (target && target !== app)
        pins.move(where, app, saved.indexOf(target));
    });
    return null;
  };
  return (name: unknown, value: unknown): AppsState | null => {
    if (!isAppsCall(name)) throw new AppsRefused();
    const given = shaped(value, FIELDS[name]);
    switch (name) {
      case 'state': {
        const open = window.appInFront();
        return {
          signedIn: window.isSignedIn(),
          here: window.isSignedIn() === true && window.isHere(),
          pins:
            window.isSignedIn() === null
              ? []
              : pins.list(side()).filter(visiblePin),
          open: open && isAvailable(open) ? open : null,
          hasOwn: window.hasOwn(),
          own: window.own().filter(isAvailable),
          kept: window.kept().filter(isAvailable),
          offline: window.isOffline(),
        };
      }
      case 'open':
        openAppIn(
          window,
          isAppId(given.app) || (isPartId(given.app) && opensMira(given.app))
            ? given.app
            : openOf(given.app)
        );
        return null;
      case 'openHere': {
        const app = appOf(given.app);
        // Offline mode allows it: nothing is loaded from the website.
        if (window.isSignedIn() === null || !window.own().includes(app))
          throw new AppsRefused();
        window.showHere(app);
        return null;
      }
      case 'onlineTasks':
      case 'onlineTrack': {
        const app = name === 'onlineTasks' ? 'tasks' : 'track';
        if (
          window.isSignedIn() !== true ||
          window.isOffline() ||
          !window.own().includes(app)
        )
          throw new AppsRefused();
        window.openWeb(appAddress(app, window.workspace()));
        return null;
      }
      case 'openShop': {
        const address = shopAddress(given.shop);
        if (address === null || window.isSignedIn() === null)
          throw new AppsRefused();
        if (window.isOffline()) throw new AppsRefused();
        window.openShop(address);
        return null;
      }
      case 'signIn': {
        const app = given.app === null ? null : openOf(given.app);
        if (window.isSignedIn() !== false || window.isOffline())
          throw new AppsRefused();
        if (app === null) window.signIn(null);
        // Nobody is asked for an account where none is needed.
        else if (
          app === 'lumen' ||
          (isAppId(app) && needsOf(app) !== 'account')
        )
          throw new AppsRefused();
        else window.signIn(appAddress(app, null));
        return null;
      }
      case 'pin':
        if (typeof given.on !== 'boolean') throw new AppsRefused();
        return pinned(pinId(given.app), given.on);
      case 'move':
        if (!Number.isSafeInteger(given.place) || Number(given.place) < 0)
          throw new AppsRefused();
        return moved(pinId(given.app), Number(given.place));
    }
  };
}
