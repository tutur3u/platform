import type { BaseWindow } from 'electron';
import type { KeptApps } from './kept-apps.ts';
import { decidePopup } from './outside.ts';
import { askToLeave, CLOSE_LIMIT_MS } from './questions.ts';
import type { Sidebar } from './sidebar.ts';
import type { Strings } from './strings.ts';
import type { Desk } from './this-mac/desk.ts';
import type { Turns } from './turns.ts';
import { decideNavigation, type NavigationDecision } from './url-policy.ts';
import type { PageEvents, WebPage } from './web-page.ts';
import type { WindowState } from './window-lifecycle.ts';

interface PageHost {
  window: BaseWindow;
  text: Strings;
  state: WindowState;
  pages: Set<WebPage>;
  turns: Turns<WebPage>;
  bar: Sidebar;
  desk: Desk;
  readonly apps: KeptApps;
  front: WebPage | null;
  readonly atDesk: boolean;
  active(): WebPage | null;
  isAtOwnHome(): boolean;
  layOut(): void;
  showBar(): void;
  showTitle(): void;
  takeColour(page: WebPage): void;
  opensLumen(page: WebPage, url: string): boolean;
  apply(page: WebPage, decision: NavigationDecision): boolean;
  raise(page: WebPage): void;
  stay(page: WebPage): void;
  bringToFront(page: WebPage): void;
  placeCover(): void;
  closePages(): void;
}

export function pageEvents(live: PageHost): PageEvents {
  // The app set is constructed after these handlers. Read it and the
  // foreground state only when the corresponding event arrives.
  const {
    window,
    text,
    state,
    pages,
    turns,
    bar,
    desk,
    active,
    isAtOwnHome,
    layOut,
    showBar,
    showTitle,
    takeColour,
    opensLumen,
    apply,
    raise,
    stay,
    bringToFront,
    placeCover,
    closePages,
  } = live;
  return {
    arrived(page, newDocument) {
      live.apps.arrived(page, newDocument);
      // Behind the app's own Home it may bring another workspace.
      if (page !== live.front && !(isAtOwnHome() && page === active())) return;
      layOut();
      showBar();
    },
    mayNavigate(page, url) {
      const ask = page.askBeforeLeaving;
      page.askBeforeLeaving = false;
      if (opensLumen(page, url)) return false;
      if (!apply(page, decideNavigation(url)) || live.apps.navigate(page, url))
        return false;
      return !ask || askToLeave(window, text);
    },
    mayRedirect(page, url) {
      if (apply(page, decideNavigation(url))) return true;
      live.apps.drop(page);
      showBar();
      return false;
    },
    popup(page, url, referrerUrl) {
      const decision = decidePopup(page.contents, url, referrerUrl);
      // Only for a frame of ours; a foreign one gets no further than here.
      if (!apply(page, decision) || opensLumen(page, url)) return;
      if (page === active()) live.apps.open(url);
      else page.load(url);
    },
    hover: (page, url) => live.apps.hover(page, url),
    title: (page) => page === live.front && showTitle(),
    // The sidebar has named what the page was sent to.
    stayed: (page) => page === live.front && !live.atDesk && showBar(),
    // Any other page brings its colour along when it comes to the front.
    colour: (page) => page === live.front && takeColour(page),
    failed(page) {
      if (live.apps.isWanted(page)) return true;
      live.apps.drop(page);
      return false;
    },
    mayDiscard(page) {
      if (!state.closing && page !== active()) {
        // A page closed to make room stays open while it holds unsaved text.
        if (!live.apps.mustClose(page)) return false;
        raise(page);
        const leave = askToLeave(window, text);
        const next = active();
        if (!leave) stay(page);
        else if (next && !live.atDesk) bringToFront(next);
        else if (live.atDesk) bar.bringForward(desk.view);
        placeCover();
        return leave;
      }
      // Another app opens beside this page. mayNavigate asks if that was wrong.
      if (!state.closing && live.apps.staysOpen(page, page.linkUrl())) {
        page.askBeforeLeaving = true;
        return true;
      }
      const isBehind = state.closing !== null || live.atDesk;
      if (state.closing) clearTimeout(state.closing);
      if (isBehind) raise(page);
      const leave = askToLeave(window, text);
      if (!leave && isBehind) stay(page);
      else if (!leave) showBar();
      else if (state.closing)
        state.closing = setTimeout(closePages, CLOSE_LIMIT_MS);
      else if (live.atDesk) bar.bringForward(desk.view);
      return leave;
    },
    closed(page) {
      const wasActive = page === active();
      pages.delete(page);
      live.apps.closed(page);
      if (page === live.front) live.front = null;
      turns.answer(page, false);
      if (window.isDestroyed()) return;
      if (state.closing && pages.size === 0) window.destroy();
      else if (!state.closing && wasActive && !live.atDesk) window.close();
    },
  };
}
