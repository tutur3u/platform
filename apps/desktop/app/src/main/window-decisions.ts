import type { BaseWindow } from 'electron';
import { BROWSER_SIGN_IN_READY, LOGIN_URL } from './config.ts';
import type { KeptApps } from './kept-apps.ts';
import { isLocked } from './lock/state.ts';
import { isManualLogin, type PendingLogin } from './oauth.ts';
import { openOutside } from './outside.ts';
import type { Strings } from './strings.ts';
import type { NavigationDecision } from './url-policy.ts';
import type { WebPage } from './web-page.ts';
import type { WindowState } from './window-lifecycle.ts';

/** Runs a decision; true when the navigation may continue in the window. */
export const applyDecision = (live: {
  window: BaseWindow;
  text: Strings;
  pendingLogin: PendingLogin;
  state: WindowState;
  pages: ReadonlySet<WebPage>;
  readonly apps: KeptApps;
  readonly atDesk: boolean;
  isCovered(): boolean;
}) => {
  const { window, text, pendingLogin, state, pages, isCovered } = live;
  return (page: WebPage, decision: NavigationDecision): boolean => {
    if (decision.action === 'allow') return true;
    // Nobody asked for what a page in the background wants to open.
    if (live.apps.isWanted(page) && !isCovered() && !isLocked()) {
      const refresh = () => pages.has(page) && page.refresh();
      const currentLogin = () =>
        !live.atDesk &&
        !isCovered() &&
        !isLocked() &&
        state.signedIn === false &&
        pages.has(page) &&
        live.apps.isWanted(page) &&
        !page.contents.isDestroyed() &&
        isManualLogin(page.contents.getURL());
      if (
        BROWSER_SIGN_IN_READY &&
        decision.action === 'oauth' &&
        !currentLogin()
      ) {
        if (!live.atDesk && state.signedIn === false && pages.has(page))
          page.load(LOGIN_URL);
        return false;
      }
      openOutside(decision, {
        window,
        text,
        pendingLogin,
        refresh,
        currentLogin,
      });
    }
    return false;
  };
};
