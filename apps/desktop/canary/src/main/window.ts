import { isManualLogin } from './oauth.ts';
import { isHidden } from '../shared/apps/native-availability.ts';
import { app, nativeTheme, powerMonitor, type WebContents } from 'electron';
import { isAppId, isOwn, needsOf } from '../shared/apps/list.ts';
import {
  type BarItem,
  barAddress,
  isBarApp,
  isOpenIn,
  isWebItem,
  OWN_SCREENS,
  savesOf,
} from './app-bar.ts';
import { isHome, placeOf, placeTeller } from './app-place.ts';
import type { AppWindow, AppWindowOptions } from './app-window.ts';
import { appsWindow } from './apps/window.ts';
import { type Cover, Covers } from './covers.ts';
import { spareMemory } from './computer.ts';
import {
  BROWSER_SIGN_IN_READY,
  LOGIN_URL,
  PRODUCT_NAME,
  START_URL,
} from './config.ts';
import { KeptApps, type Picture } from './kept-apps.ts';
import { LastLook } from './last-look.ts';
import { Curtain } from './lock/curtain.ts';
import { hasQuestion, isLocked, whenOpen } from './lock/state.ts';
import { decidePopup, openOutside } from './outside.ts';
import { isSettingsPlace } from './pages/settings-pages.ts';
import { askToClose, askToLeave, CLOSE_LIMIT_MS } from './questions.ts';
import { onSearchKey } from './search/search-key.ts';
import { Over } from './settings/over.ts';
import { Sidebar } from './sidebar.ts';
import { watchSignIn } from './sign-in-cookie.ts';
import { languageOf } from './strings.ts';
import { localDestination } from './deep-link.ts';
import { Desk } from './this-mac/desk.ts';
import { Turns } from './turns.ts';
import {
  decideNavigation,
  isFirstPartyUrl,
  isLabLink,
  type NavigationDecision,
} from './url-policy.ts';
import { onColours, ownColour } from './theme/theme.ts';
import { type PageEvents, WebPage } from './web-page.ts';

export function createAppWindow(options: AppWindowOptions): AppWindow {
  const { locale, text, pendingLogin, use, thisMac, notes } = options;
  const { firstStart, lumen, pages: ownPages, settings, pins } = options;
  const { choosing, fold, home, libraries = null, search = null } = options;
  const { setMode } = options;
  let { initialUrl } = options;
  let colour = nativeTheme.shouldUseDarkColors ? '#1d1a22' : '#ffffff';
  const curtain = new Curtain(colour);
  const { window } = curtain;
  const over = new Over(
    ...([curtain, settings, search?.pages ?? null, ownPages] as const),
    () => focus()
  );
  /** Everything but Settings and the search box, which lie over it. */
  const { stage } = over;
  const isFocused = () => curtain.isFocused() && !over.isOpen;
  const isCovered = () => covers.front !== null || over.isOpen;
  /** Null until the sign-in cookie has been read. */
  let signedIn: boolean | null = null;
  /** The last app chosen before that. It opens as soon as that is known. */
  const localLink = (address: string) => {
    const target = localDestination(address);
    if (target === 'lumen' && !lumen && !ownPages?.has('chat')) return null;
    return target;
  };
  let early: BarItem | null = initialUrl ? localLink(initialUrl) : null;
  if (early) initialUrl = undefined;
  /** The screens of this Mac are in front, over any web page. */
  let atDesk = false;
  /** They are, until the web page the person asked for has drawn. */
  let leaving = false;
  /** They come over a web page, which keeps its place until then. */
  let arriving = false;
  /** Lumen or the app's own pages, over whatever is in front. */
  const covers = new Covers(stage, [ownPages, lumen]);
  /** The app's own Home, which is a page of the account all the same. */
  const isAtOwnHome = () => covers.item === 'home';
  /** What was typed in the app's own screens is saved, or may be lost. */
  let ownSaved = false;
  let asking = false;
  const pages = new Set<WebPage>();
  /** The page on top. It follows `apps.active` once that page has drawn. */
  let front: WebPage | null = null;
  const turns = new Turns<WebPage>();
  let closing: NodeJS.Timeout | null = null;
  let quitting = false;
  /** The web page needs no account. It isn't the sign-in that has begun. */
  let isGuest = false;
  const picture = new LastLook(window, stage);

  const active = () => apps.active as WebPage | null;

  /** Fills the window; pages behind keep the size, so they return in place. */
  const layOut = () => {
    const area = bar.place();
    over.layOut();
    desk.setBounds(arriving ? bar.pageBeside(atStart() ? 0 : 1) : area);
    for (const page of pages) page.view.setBounds(bar.pageBeside());
    covers.setBounds(area);
    picture.setBounds(area);
  };

  const showPicture = (last: Picture | null) => {
    if (window.isDestroyed()) return;
    if (!last) {
      // The chosen app covers it once it is in front.
      if (!picture.isThere || front !== active()) return;
      picture.remove();
      if (!atDesk && !covers.front) front?.show();
      return;
    }
    if (covers.front || !picture.show(last, bar.width)) return;
    layOut();
    // Nobody may type or click in the app underneath.
    if (isFocused()) bar.focus();
    front?.hide();
  };

  const showTitle = () =>
    window.setTitle(
      (!isLocked() && covers.item === 'chat' && text.lumen) ||
        (!isLocked() &&
          !atDesk &&
          !covers.front &&
          front?.contents.getTitle()) ||
        PRODUCT_NAME
    );

  const pageOf = (contents: WebContents) =>
    [...pages].find((page) => page.contents === contents);

  /** The window looks like the page in front. */
  const takeColour = (page: WebPage) => {
    colour = page.colour;
    window.setBackgroundColor(colour);
  };

  const placeCover = () => {
    covers.place((view) => bar.bringForward(view));
    if (covers.front) layOut();
  };

  const bringToFront = (page: WebPage) => {
    if (page !== active() || window.isDestroyed()) return;
    // Nobody sees it, so it must not believe so. `leaveCover` asks again.
    if (covers.front) {
      page.hide();
      // Behind the own Home it may have brought another workspace.
      if (isAtOwnHome()) showBar();
      return;
    }
    if (atDesk) {
      if (!leaving) return bar.bringForward(desk.view);
      // The screens of this Mac stay until there is something to see.
      void page.drawn().then(() => {
        if (!leaving) return;
        atDesk = false;
        leaving = false;
        bringToFront(page);
      });
      return;
    }
    front = page;
    // A slow page may finish while the profile menu has the keyboard.
    bar.bringForward(page.view);
    takeColour(page);
    picture.remove();
    placeCover();
    for (const other of pages) if (!apps.isWanted(other)) other.hide();
    const place = placeOf(page.url());
    if (isBarApp(place?.app)) use.opened(place.app, apps.workspace);
    if (isFocused() && !bar.hasMenu) page.contents.focus();
    showTitle();
    turns.answer(page, true);
    layOut();
    bar.setWaiting(apps.isWaiting);
    showBar();
  };

  /** The item of the bar for what is in front now. */
  const marked = (): string | null => {
    if (covers.front)
      return isAtOwnHome()
        ? 'platform'
        : covers.item === 'chat'
          ? 'lumen'
          : covers.item;
    if (atDesk) return desk.item;
    const app = placeOf(front?.url() ?? '')?.app;
    return app ?? (signedIn === false ? 'user' : null);
  };

  /** The first page is all there is, until the person has chosen. */
  const atStart = () =>
    signedIn === null
      ? !firstStart.isDone
      : desk.isFirst && (atDesk || !front) && !leaving && !covers.front;
  const placeBar = () => bar.slide(atStart(), signedIn === false, arriving);

  /** The person has chosen this Mac. The page of it may lie under a cover. */
  const isHere = () => signedIn === false || (atDesk && !arriving);
  const tellPlace = placeTeller(isHere);

  /** `opening` is marked at once; its page follows when it has drawn. */
  const showBar = (opening?: string) => {
    const item = opening ?? marked();
    const isHomeHere = isAtOwnHome();
    bar.update({
      active: over.isSettings && signedIn === false ? 'settings' : item,
      signedIn: signedIn !== false,
      here: isHere(),
      // In another library, Home opens and not the app behind it.
      open: {
        workspace: apps.workspace,
        page: isHomeHere ? START_URL : active()?.url(),
      },
      saves: savesOf(
        !covers.front && desk.asks ? null : item,
        (covers.front !== null && !isHomeHere) || (atDesk && !leaving)
      ),
      leaving: atDesk && leaving,
    });
    placeBar();
    tellPlace();
    desk.setInFront(atDesk && !leaving && !covers.front);
    home?.at(apps.workspace, isHomeHere);
  };

  /** Brings the screens of this Mac to the front. */
  const toDesk = () => {
    pendingLogin.cancel();
    leaving = false;
    bar.setWaiting(false);
    apps.leave();
    if (atDesk) {
      picture.remove();
      placeCover();
    } else {
      atDesk = true;
      arriving = front !== null;
      layOut();
      stage.addChildView(desk.view, 0);
      void desk.drawn().then(() => {
        if (window.isDestroyed()) return;
        arriving = false;
        showBar();
        if (!atDesk || leaving) return;
        bar.bringForward(desk.view);
        picture.remove();
        placeCover();
        for (const page of pages) page.hide();
        if (isFocused() && !covers.front && !bar.hasMenu) desk.focus();
      });
    }
    showTitle();
    showBar();
  };

  /** Shows the page the person was on, once it has something to show. */
  const resume = () => {
    const next = active();
    if (apps.isWaiting || !next) return;
    void next.drawn().then(() => {
      if (pages.has(next)) next.show();
    });
  };

  /** These need no account, and start with the first click. */
  const toCover = (cover: Cover | null, isUnder = false) => {
    if (!cover) return;
    if (!isUnder) over.close();
    if (desk.isFirst) return openSignedOut('platform');
    covers.front = cover;
    void cover.open();
    if (cover === ownPages) ownPages.changed();
    cover.setColour(ownColour());
    coverChanged();
    if (isFocused() && !bar.hasMenu) cover.focus();
    showTitle();
    showBar();
  };

  const toOwnPage = (place: string) => {
    if (isSettingsPlace(place) && !desk.isFirst) return over.open(place);
    if (!desk.isFirst && place === '/chat') bar.showList('chat');
    if (!desk.isFirst && signedIn && place === '/chat' && ownPages?.has('chat'))
      use.opened('lumen', apps.workspace);
    if (!desk.isFirst) ownPages?.go(place);
    toCover(ownPages);
  };

  /** The app's own Home. What lies over it stays there with `isUnder`. */
  const toOwnHome = (isUnder = false) => {
    ownPages?.go('/home');
    toCover(ownPages, isUnder);
  };

  const coverChanged = () => {
    const { front: cover, view: before } = covers;
    if (!cover || window.isDestroyed()) return;
    placeCover();
    // Until then, the page before it stays.
    if (covers.isShown) picture.remove();
    for (const page of covers.isShown ? pages : []) page.hide();
    if (covers.view !== before && isFocused() && !bar.hasMenu) cover.focus();
    bar.setWaiting(cover.state === 'starting');
    showTitle();
    showBar();
  };

  /** Back to what was in front. It covers the last one once it has drawn. */
  const leaveCover = () => {
    over.close();
    uncover();
  };
  const uncover = () => {
    if (!covers.front) return;
    covers.front = null;
    showTitle();
    bar.setWaiting(leaving || apps.isWaiting);
    if (atDesk) {
      placeCover();
      if (isFocused()) desk.focus();
    }
    if (!atDesk || leaving) resume();
  };

  /** Leaves the screens of this Mac, for the last web page or for another. */
  const toWeb = (url: string | null, opening?: string) => {
    leaving = true;
    bar.setWaiting(true);
    showBar(opening);
    apps.comeBack(url);
    // Another page comes by itself, once it has drawn.
    resume();
  };

  /** Back to the page of the account, where the person left it. */
  const goOnline = () => {
    leaveCover();
    if (!atDesk) return showBar();
    const page = active();
    toWeb(page ? null : START_URL, placeOf(page?.url() ?? '')?.app);
  };
  const hasBegun = () => active() !== null && !isGuest;

  /** Only after a click: until then nothing is loaded from the website. */
  const startSignIn = (address?: string) => {
    leaveCover();
    // Someone who has begun to sign in finds that page as they left it.
    // An app that opens in the browser is no page to sign in on.
    const given = address && isFirstPartyUrl(address) ? address : null;
    const url = given ?? (hasBegun() ? null : START_URL);
    isGuest = false;
    if (atDesk) toWeb(url, 'user');
    else if (url !== null && signedIn === false) openWeb(url, 'user');
  };

  const openSignedOut = (app: BarItem) => {
    if (app === 'user') {
      // The planner of this Mac may have a question first.
      if (isGuest) toDesk();
      return desk.signIn();
    }
    const screen = OWN_SCREENS[app];
    if (!screen && isWebItem(app)) {
      if (isAppId(app) && needsOf(app) === 'web')
        return openWeb(barAddress(app, null), app);
      if (ownPages) return toOwnPage(`/apps/${app}/sign-in`);
      if (isBarApp(app))
        desk.askToSignIn(app, text[app], barAddress(app, null));
    } else desk.show(screen ?? 'home');
    toDesk();
  };

  /** The window shows no other host, and no check of a link sees this one. */
  const wentOutside = (address: string): boolean => {
    const from = { window, text, pendingLogin, refresh() {} };
    return openOutside(decideNavigation(address), from);
  };

  /**
   * `app` is what the bar marks. An open app stays where the person is, unless
   * exactly this address is meant.
   */
  const openWeb = (address: string, app?: string, isExact = false) => {
    if (wentOutside(address)) return;
    leaveCover();
    isGuest = signedIn === false && app !== 'user';
    const page = active();
    const isOpen = page && app && !isExact && isOpenIn(page, app);
    if (atDesk) return toWeb(isOpen ? null : address, app);
    if (!page) return;
    // Typing goes on in the page, not in the bar.
    if (isFocused()) front?.contents.focus();
    // Over an app still loading, perhaps.
    if (isOpen) apps.stayOn(page);
    showBar(isOpen ? undefined : app);
    if (!isOpen) apps.open(address);
  };

  const openApp = (app: BarItem) => {
    if (isLocked()) return;
    if (isHidden(app)) app = 'apps';
    if (signedIn === null) early = app;
    if (app === 'lumen') {
      if (lumen) return toCover(lumen);
      if (signedIn !== null && ownPages?.has('chat')) return toOwnPage('/chat');
      return;
    }
    if (app === 'settings') return toOwnPage('/settings');
    if (signedIn === null) return;
    if (app === 'platform' && signedIn && !atDesk && home?.isOn())
      return toOwnHome();
    if (app !== 'chat' && isOwn(app, !isHere()) && ownPages?.has(app))
      return toOwnPage(`/${app}`);
    if (app === 'apps' && ownPages) return toOwnPage('/apps');
    // An app opens in the library that the sidebar names.
    const screen = app === 'mac' ? 'home' : isHere() && OWN_SCREENS[app];
    const address =
      signedIn && !screen && isWebItem(app)
        ? barAddress(app, apps.workspace)
        : null;
    // Before anything leaves the front: then the window stays as it is.
    if (address && wentOutside(address)) return;
    leaveCover();
    if (signedIn && screen) {
      // This Mac opens as it was left, and from the start if it is showing.
      if (app !== 'mac' || (atDesk && !leaving)) desk.show(screen);
      return toDesk();
    }
    if (!signedIn) return openSignedOut(app);
    if (address) openWeb(address, app);
  };

  const lumenInFront = () =>
    covers.item === 'lumen' && !over.isOpen && !window.isMinimized();
  /** Only with a planner or an account chosen, and with nothing to answer. */
  const openSearch = () => {
    if (!search?.isOn() || isLocked() || hasQuestion()) return;
    if (desk.isFirst || signedIn === null) return;
    over.turnSearch();
  };
  // Over a question the key is taken too, and does nothing.
  const stopSearchKey = onSearchKey({
    takes: () =>
      search?.isOn() === true &&
      // Not for a page in another window.
      curtain.isFocused() &&
      !over.isSettings &&
      !lumenInFront(),
    press: openSearch,
  });

  const bar = new Sidebar({
    ...{ window, stage, fold, choosing, text, locale, libraries, setMode },
    ...{ moved: () => layOut(), focus: () => focus() },
    choose(here) {
      if (here) openApp('mac');
      // Home is a page of the account already.
      else if (!isAtOwnHome()) goOnline();
    },
    ...{
      hasLumen: lumen !== null || !!ownPages?.has('chat'),
      hasPages: ownPages !== null,
    },
    ...{ pins: () => pins?.all, side: options.side },
    open: openApp,
    openPage(url) {
      // Of the library that is open, somebody wants the website's own Home.
      const isOther =
        placeOf(url)?.workspace !== (apps.workspace ?? 'personal');
      const isStill = isAtOwnHome() && isHome(url) && isOther;
      openWeb(url);
      if (isStill) toOwnHome();
    },
    openOwn: ownPages && toOwnPage,
    onHere: options.onHere,
    ...(search && { search: { isOn: search.isOn, open: openSearch } }),
    hover(app) {
      // The website hears nothing of what the person does on this Mac.
      const page = signedIn && atDesk ? null : active();
      if (page) apps.hover(page, app ? barAddress(app, apps.workspace) : '');
    },
  });
  const desk = new Desk({
    ...{ mac: thisMac, notes, firstStart, window },
    ...{ pages: ownPages, side: options.side },
    language: languageOf(locale),
    colour: ownColour(),
    isSignedIn: () => signedIn !== false,
    ...{ hasBegun, signIn: startSignIn },
    openLumen: lumen && (() => toCover(lumen)),
    changed: () => showBar(),
  });
  stage.addChildView(desk.view, 0);

  /** A link of our website to Lumen. In an app without it, it is a page. */
  const opensLumen = (page: WebPage, url: string): boolean => {
    if ((!lumen && !ownPages?.has('chat')) || !isLabLink(url)) return false;
    if (isWanted(page)) openApp('lumen');
    return true;
  };

  /** Runs a decision; true when the navigation may continue in the window. */
  const apply = (page: WebPage, decision: NavigationDecision): boolean => {
    if (decision.action === 'allow') return true;
    // Nobody asked for what a page in the background wants to open.
    if (apps.isWanted(page) && !isCovered() && !isLocked()) {
      const refresh = () => pages.has(page) && page.refresh();
      const currentLogin = () =>
        !atDesk &&
        !isCovered() &&
        !isLocked() &&
        signedIn === false &&
        pages.has(page) &&
        apps.isWanted(page) &&
        !page.contents.isDestroyed() &&
        isManualLogin(page.contents.getURL());
      if (
        BROWSER_SIGN_IN_READY &&
        decision.action === 'oauth' &&
        !currentLogin()
      ) {
        if (!atDesk && signedIn === false && pages.has(page))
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

  const events: PageEvents = {
    arrived(page, newDocument) {
      apps.arrived(page, newDocument);
      // Behind the app's own Home it may bring another workspace.
      if (page !== front && !(isAtOwnHome() && page === active())) return;
      layOut();
      showBar();
    },
    mayNavigate(page, url) {
      const ask = page.askBeforeLeaving;
      page.askBeforeLeaving = false;
      if (opensLumen(page, url)) return false;
      if (!apply(page, decideNavigation(url)) || apps.navigate(page, url))
        return false;
      return !ask || askToLeave(window, text);
    },
    mayRedirect(page, url) {
      if (apply(page, decideNavigation(url))) return true;
      apps.drop(page);
      showBar();
      return false;
    },
    popup(page, url, referrerUrl) {
      const decision = decidePopup(page.contents, url, referrerUrl);
      // Only for a frame of ours; a foreign one gets no further than here.
      if (!apply(page, decision) || opensLumen(page, url)) return;
      if (page === active()) apps.open(url);
      else page.load(url);
    },
    hover: (page, url) => apps.hover(page, url),
    title: (page) => page === front && showTitle(),
    // The sidebar has named what the page was sent to.
    stayed: (page) => page === front && !atDesk && showBar(),
    // Any other page brings its colour along when it comes to the front.
    colour: (page) => page === front && takeColour(page),
    failed(page) {
      if (apps.isWanted(page)) return true;
      apps.drop(page);
      return false;
    },
    mayDiscard(page) {
      if (!closing && page !== active()) {
        // A page closed to make room stays open while it holds unsaved text.
        if (!apps.mustClose(page)) return false;
        raise(page);
        const leave = askToLeave(window, text);
        const next = active();
        if (!leave) stay(page);
        else if (next && !atDesk) bringToFront(next);
        else if (atDesk) bar.bringForward(desk.view);
        placeCover();
        return leave;
      }
      // Another app opens beside this page. mayNavigate asks if that was wrong.
      if (!closing && apps.staysOpen(page, page.linkUrl())) {
        page.askBeforeLeaving = true;
        return true;
      }
      const isBehind = closing !== null || atDesk;
      if (closing) clearTimeout(closing);
      if (isBehind) raise(page);
      const leave = askToLeave(window, text);
      if (!leave && isBehind) stay(page);
      else if (!leave) showBar();
      else if (closing) closing = setTimeout(closePages, CLOSE_LIMIT_MS);
      else if (atDesk) bar.bringForward(desk.view);
      return leave;
    },
    closed(page) {
      const wasActive = page === active();
      pages.delete(page);
      apps.closed(page);
      if (page === front) front = null;
      turns.answer(page, false);
      if (window.isDestroyed()) return;
      if (closing && pages.size === 0) window.destroy();
      else if (!closing && wasActive && !atDesk) window.close();
    },
  };

  /** Shows the page a question is about. */
  const raise = (page: WebPage) => {
    over.close();
    page.view.setVisible(true);
    stage.addChildView(page.view);
  };

  const closePages = () => {
    for (const page of [...pages]) page.close();
  };

  /** Someone chose to keep a page, so it is the one in front again. */
  const stay = (page: WebPage) => {
    closing = null;
    quitting = false;
    ownSaved = false;
    atDesk = false;
    covers.front = null;
    leaving = false;
    apps.stayOn(page);
    bringToFront(page);
    void desk.stayed();
  };

  const apps = new KeptApps({
    spareMemory,
    ahead: () =>
      closing || window.isDestroyed() ? [] : use.addresses(apps.workspace),
    mayLoadAhead: (place) => use.mayLoadAhead(place),
    createPage() {
      const page = new WebPage({
        ...{ locale, colour, events, bringToFront },
        hasLumen: lumen !== null,
        libraries,
      });
      pages.add(page);
      // Behind the front page, but in the window: hidden pages do not draw.
      stage.addChildView(page.view, 0);
      layOut();
      return page;
    },
    onWaiting(waiting) {
      front?.setWaiting(waiting);
      if (!covers.front) bar.setWaiting(waiting);
    },
    onPicture: showPicture,
  });

  const stopSignIn = watchSignIn({
    onChanging() {
      apps.identityUnknown();
      bar.signInChanging();
    },
    onSettled(next, previous) {
      if (window.isDestroyed()) return;
      // Before the pages of this person load ahead by these counts.
      if (next !== undefined) use.belongsTo(next?.person ?? null);
      const isFirst = signedIn === null;
      // A sign-in that can't be read is still somebody's.
      signedIn = next !== null;
      over.askAgain();
      bar.signInSettled(next);
      if (next && !firstStart.isDone) firstStart.done();
      if (next === null && previous) {
        over.close();
        if (isAtOwnHome()) covers.front = null;
        apps.clear();
        toDesk();
      }
      apps.identitySettled(next, previous);
      // Someone who just signed in needs no page that asks for it.
      if (!isFirst) return desk.show(desk.screen);
      if (signedIn) {
        apps.start(initialUrl ?? START_URL);
        if (next && !initialUrl && home?.isOn()) toOwnHome(true);
        // The screens stay away, but the Apps page has to know what is here.
        void whenOpen()
          .then(() => desk.look())
          .then(() => ownPages?.changed())
          .then(() => over.askAgain());
      } else if (initialUrl) askToSignIn(initialUrl);
      else openSignedOut('platform');
      if (early && early !== 'settings' && early !== marked()) openApp(early);
    },
  });

  /** A link from elsewhere: the person decides whether to sign in for it. */
  const askToSignIn = (url: string) => {
    const app = placeOf(url)?.app;
    const name = isBarApp(app) ? app : null;
    desk.askToSignIn(name, name ? text[name] : '', url);
    toDesk();
  };

  /** They ask before the web pages do, and stop only with the window. */
  const saveOwn = async () => {
    over.close();
    asking = true;
    const saved = (await desk.save()) || (await askToClose(window, text));
    ownSaved =
      saved &&
      (await covers.mayClose()) &&
      ((await options.mayClose?.()) ?? true);
    asking = false;
    if (window.isDestroyed()) return;
    if (ownSaved) return window.close();
    quitting = false;
    void desk.stayed();
  };

  window.on('resize', layOut);
  const focus = () => {
    showTitle();
    if (over.isOpen) return curtain.isFocused() && over.focus();
    const shown = covers.front ?? (atDesk ? desk : front?.contents);
    // A click from another app brings the window here, and opens this menu.
    if (isFocused() && !bar.hasMenu) shown?.focus();
  };
  window.on('focus', focus);
  curtain.opened = focus;
  const stopColours = onColours(() => {
    desk.setColour(ownColour());
    covers.setColour(ownColour());
    layOut();
    showBar();
  });
  window.on('close', (event) => {
    if (!ownSaved) {
      event.preventDefault();
      if (!asking) void saveOwn();
      return;
    }
    if (pages.size === 0) return;
    // Each page may still ask to keep unsaved text.
    event.preventDefault();
    if (closing) return;
    closing = setTimeout(closePages, CLOSE_LIMIT_MS);
    for (const page of [...pages]) page.closeIfSaved();
  });
  const onQuit = () => void (quitting = true);
  app.on('before-quit', onQuit);
  window.on('closed', () => {
    apps.stop();
    stopSignIn();
    app.removeListener('before-quit', onQuit);
    stopColours();
    stopSearchKey();
    bar.close();
    desk.close();
    if (closing) clearTimeout(closing);
    // Closing the pages held the quit back; go on with it.
    if (quitting) app.quit();
  });

  placeBar();
  layOut();
  /** Nobody sees a web page while the app's own screens are in front. */
  const isWanted = (page: WebPage) =>
    !isLocked() && apps.isWanted(page) && !isCovered() && (!atDesk || leaving);
  return {
    window,
    acceptsQuestions: () => !asking && !ownSaved && !closing && !quitting,
    recentLumen: () =>
      signedIn === true &&
      !!ownPages?.has('chat') &&
      use.recentLumen(apps.workspace),
    async quitForUpdate() {
      // Web pages can ask about unsaved text. Never start that sequence
      // without a person, or interrupt a question already on screen.
      // The system clock for input is rounded down to whole seconds. A
      // fresh event during either save or the Chat check must cancel this
      // attempt even if the person stops typing before the reply arrives.
      const start = performance.now();
      const quiet = () =>
        powerMonitor.getSystemIdleTime() >=
          2 + Math.ceil((performance.now() - start) / 1000) &&
        !window.isDestroyed() &&
        !hasQuestion() &&
        !over.isOpen &&
        !isLocked() &&
        pages.size === 0 &&
        !lumen &&
        (!ownPages || ['open', 'closed'].includes(ownPages.state));
      if (asking || quitting || ownSaved || closing || !quiet()) return;
      asking = true;
      try {
        if (!(await desk.save()) || !quiet()) return;
        if (ownPages && !(await ownPages.save())) return;
        if (!quiet()) return;
        if ((await options.mayClose?.(true)) === false || !quiet()) return;
        ownSaved = true;
        quitting = true;
        window.close();
      } catch {
        ownSaved = false;
      } finally {
        asking = false;
        if (!ownSaved) quitting = false;
      }
    },
    open(url) {
      const target = localLink(url);
      if (target) return openApp(target);
      leaveCover();
      if (signedIn === null) initialUrl = url;
      // Someone who is signing in may be on the way back from the browser.
      else if (!signedIn && atDesk) askToSignIn(url);
      else if (atDesk) toWeb(url);
      else {
        const page = active();
        if (page && apply(page, decideNavigation(url))) apps.open(url);
      }
    },
    openApp,
    openAt: (address, isExact) =>
      openWeb(address, placeOf(address)?.app, isExact),
    apps: appsWindow({
      ...{
        desk,
        isHere,
        marked,
        openApp,
        openWeb,
        openPage: (path: string) =>
          toOwnPage(path.replace(/^\/lumen(?=\/|$)/, '/chat')),
      },
      // Only the private document route and engine still use /chat.
      hasPage: (app) =>
        app !== 'chat' &&
        ownPages?.has(app === 'lumen' ? 'chat' : app) === true,
      isSignedIn: () => signedIn,
      workspace: () => apps.workspace,
      signIn: startSignIn,
    }),
    desk() {
      if (signedIn !== null) {
        leaveCover();
        toDesk();
      }
      return desk;
    },
    ...{ coverChanged, lumenInFront },
    drawBar() {
      // Its switch in Labs was turned off, so today's Home comes back.
      if (isAtOwnHome() && !home?.isOn()) uncover();
      bar.draw();
    },
    settingsChanged() {
      over.changed();
      // Two settings on top of each other would be one too many.
      if (over.isSettings) lumen?.leaveSettings();
      showBar();
    },
    openSearch(byKeys) {
      if (!byKeys || !lumenInFront()) openSearch();
    },
    reload() {
      if (isCovered()) return;
      if (atDesk) void desk.refresh();
      else active()?.refresh();
    },
    back() {
      if (over.isOpen) return over.back();
      if (covers.front) {
        if (covers.front === ownPages && ownPages?.back()) return;
        leaveCover();
        return showBar();
      }
      const page = active();
      if (!atDesk) {
        if (!page?.back() && !apps.back() && desk.isFirst)
          openSignedOut('platform');
      } else if (page && !atStart()) goOnline();
    },
    forward: () => atDesk || isCovered() || active()?.forward(),
    isWanted(contents) {
      const page = pageOf(contents);
      return page !== undefined && isWanted(page);
    },
    async inFront(contents) {
      const page = pageOf(contents);
      if (!page || !isWanted(page)) return false;
      if (!atDesk && page === front && page === active()) return true;
      return turns.wait(page);
    },
  };
}
