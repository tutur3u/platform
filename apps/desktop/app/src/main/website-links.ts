import type { BarItem } from './app-bar.ts';
import type { AppWindowOptions } from './app-window.ts';
import { comesHome, isMiraLink } from './own-links.ts';
import { isLabLink } from './url-policy.ts';
import type { WebPage } from './web-page.ts';
import type { WindowState } from './window-lifecycle.ts';

type Parts = {
  state: WindowState;
  home: AppWindowOptions['home'];
  hasLumen: boolean;
  isHere(): boolean;
  isWanted(page: WebPage): boolean;
  toOwnHome(): void;
  openApp(app: BarItem): void;
};

/** Where a page of the website leads to something that the app has itself. */
export const websiteLinks = (parts: Parts) => ({
  /** A link of our website to Mira. In an app without it, it is a page. */
  opensLumen(page: WebPage, url: string): boolean {
    if (!parts.hasLumen || !(isLabLink(url) || isMiraLink(url))) return false;
    if (parts.isWanted(page)) parts.openApp('lumen');
    return true;
  },
  /**
   * A page of the website went to a Home. The app's own Home comes in front of
   * it. "Open web Home" is no link in a page, so it still leads to the website.
   */
  coverHome(from: string, to: string): void {
    const { state, home } = parts;
    if (!state.signedIn || !home?.isOn() || !comesHome(from, to)) return;
    if (parts.isHere()) parts.openApp('platform');
    else parts.toOwnHome();
  },
});
