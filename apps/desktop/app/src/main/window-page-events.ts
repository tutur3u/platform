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
import { isMiraLink } from './own-links.ts';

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
  showsPlace(): boolean;
  layOut(): void;
  showBar(): void;
  showTitle(): void;
  takeColour(page: WebPage): void;
  opensLumen(page: WebPage, url: string): boolean;
  /** The app's own Home covers that of the website, if this leads to one. */
  coverHome(from: string, to: string): void;
  isWanted(page: WebPage): boolean;
  apply(page: WebPage, decision: NavigationDecision): boolean;
  raise(page: WebPage): void;
  stay(page: WebPage): void;
  bringToFront(page: WebPage): void;
  placeCover(): void;
  closePages(): void;
  /** A page came, so a sign-in may be over. */
  comeBack(): void;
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
    showsPlace,
    layOut,
    showBar,
    showTitle,
    takeColour,
    opensLumen,
    coverHome,
    isWanted,
    apply,
    raise,
    stay,
    bringToFront,
    placeCover,
    closePages,
    comeBack,
  } = live;
  /** Where each page was before it changed its address without a load. */
  const last = new WeakMap<WebPage, string>();
  return {
    arrived(page, newDocument) {
      const url = page.url();
      const before = last.get(page);
      last.set(page, url);
      live.apps.arrived(page, newDocument);
      // The website often goes on without loading a page, and asks nobody.
      if (!newDocument && before && isWanted(page)) {
        if (isMiraLink(url) && !isMiraLink(before)) {
          // The page is back where it was, for whoever returns to it.
          if (opensLumen(page, url)) page.back();
        } else coverHome(before, url);
      }
      if (page === active()) comeBack();
      // Behind a page of ours it may bring another workspace.
      if (page !== live.front && !(showsPlace() && page === active())) return;
      layOut();
      showBar();
    },
    mayNavigate(page, url) {
      const ask = page.askBeforeLeaving;
      page.askBeforeLeaving = false;
      if (opensLumen(page, url)) return false;
      const from = page.url();
      const wasWanted = isWanted(page);
      if (!apply(page, decideNavigation(url))) return false;
      const isTaken = live.apps.navigate(page, url);
      const leaves = isTaken || !ask || askToLeave(window, text);
      if (leaves && wasWanted) coverHome(from, url);
      return leaves && !isTaken;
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
      const from = page.url();
      const wasWanted = isWanted(page);
      if (page === active()) live.apps.open(url);
      else page.load(url);
      if (wasWanted) coverHome(from, url);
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
      // Offline mode comes on. The person may stay with this page instead.
      if (state.offline.isOn && !state.closing) {
        raise(page);
        const leave = askToLeave(window, text);
        if (!leave) stay(page);
        else if (live.atDesk) bar.bringForward(desk.view);
        placeCover();
        if (leave) state.offline.again();
        return leave;
      }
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
      if (state.offline.isOn && pages.size === 0) state.offline.end(true);
      if (state.closing && pages.size === 0) window.destroy();
      else if (!state.closing && wasActive && !live.atDesk) window.close();
    },
  };
}
