import { isAppId, needsOf } from '../shared/apps/list.ts';
import {
  type BarItem,
  barAddress,
  isBarApp,
  isWebItem,
  OWN_SCREENS,
} from './app-bar.ts';
import type { AppWindowOptions } from './app-window.ts';
import type { WayBack } from './chosen-place.ts';
import { START_URL } from './config.ts';
import type { Curtain } from './lock/curtain.ts';
import { ownLogin } from './native-login/in-window.ts';
import type { Desk } from './this-mac/desk.ts';
import { isFirstPartyUrl } from './url-policy.ts';
import type { WindowState } from './window-lifecycle.ts';

type Parts = {
  curtain: Curtain;
  language: 'en' | 'vi';
  /** Back to what has the keyboard in this window. */
  focus(): void;
  state: WindowState;
  way: WayBack;
  desk: Desk;
  text: AppWindowOptions['text'];
  ownPages: AppWindowOptions['pages'];
  isStopped(): boolean;
  isAtDesk(): boolean;
  hasBegun(): boolean;
  /** A page that needs no account is in front of the website's. */
  guest: { isThere(): boolean; ends(): void };
  ownApp(): string | null;
  leaveCover(): void;
  toDesk(): void;
  toOwnPage(place: string): void;
  toWeb(url: string | null, opening?: string): void;
  openWeb(address: string, app?: string): void;
};

/** What a window does for somebody who is signed out, or who signs in now. */
export function signInWays(at: Parts) {
  const { state, way, desk, text, ownPages, guest } = at;

  /** Our own form. What it can't do goes on at the website. */
  const login = ownLogin({
    ...{ curtain: at.curtain, language: at.language, focus: at.focus },
    website: () => onWebsite(),
  });

  /** Only after a click: until then nothing is loaded from the website. */
  const startSignIn = (address?: string) => {
    if (at.isStopped()) return;
    const isPlain = !address && !at.hasBegun() && state.signedIn === false;
    if (!isPlain || !login.isThere) return onWebsite(address);
    if (login.isOpen) return login.focus();
    way.begins(false, at.ownApp());
    at.leaveCover();
    void login.open();
  };

  const onWebsite = (address?: string) => {
    if (at.isStopped()) return;
    // Someone who has begun to sign in finds that page as they left it.
    // An app that opens in the browser is no page to sign in on.
    const given = address && isFirstPartyUrl(address) ? address : null;
    way.begins(given !== null, at.ownApp());
    at.leaveCover();
    const url = given ?? (at.hasBegun() ? null : START_URL);
    guest.ends();
    if (at.isAtDesk()) at.toWeb(url, 'user');
    else if (url !== null && state.signedIn === false) at.openWeb(url, 'user');
  };

  const openSignedOut = (app: BarItem) => {
    if (app === 'user') {
      // The sign-in begins from this Mac, not from a page without an account.
      if (guest.isThere()) at.toDesk();
      return desk.signIn();
    }
    const screen = OWN_SCREENS[app];
    if (!screen && isWebItem(app)) {
      if (isAppId(app) && needsOf(app) === 'web')
        return at.openWeb(barAddress(app, null), app);
      if (ownPages) return at.toOwnPage(`/apps/${app}/sign-in`);
      if (isBarApp(app))
        desk.askToSignIn(app, text[app], barAddress(app, null));
    } else desk.show(screen ?? 'home');
    at.toDesk();
  };

  return { login, startSignIn, openSignedOut };
}
