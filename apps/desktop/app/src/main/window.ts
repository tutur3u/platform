import { isHidden } from '../shared/apps/native-availability.ts';
import { nativeTheme, type WebContents } from 'electron';
import { isAppId, isOwn, needsOf } from '../shared/apps/list.ts';
import {
  type BarItem,
  barAddress,
  isBarApp,
  isOpenIn,
  isWebItem,
  markOf,
  OWN_SCREENS,
  savesOf,
  settingsForApp,
} from './app-bar.ts';
import { isHome, placeOf, placeTeller } from './app-place.ts';
import type { AppWindow, AppWindowOptions } from './app-window.ts';
import { ChosenPlace, sameOnline, WayBack } from './chosen-place.ts';
import { choosePlaceIn } from './place-choice.ts';
import { attachWindow, WindowState } from './window-lifecycle.ts';
import { websiteLinks } from './website-links.ts';
import { type Cover, Covers } from './covers.ts';
import { spareMemory } from './computer.ts';
import { PRODUCT_NAME, START_URL } from './config.ts';
import { KeptApps, type Picture } from './kept-apps.ts';
import { LastLook } from './last-look.ts';
import { livesWith } from './closing.ts';
import { Curtain } from './lock/curtain.ts';
import { isOn, isQuiet } from './offline/gate.ts';
import { offlineRules } from './offline/window.ts';
import { isLocked } from './lock/state.ts';
import { openOutside } from './outside.ts';
import { isSettingsPlace } from './pages/settings-pages.ts';
import { applyDecision } from './window-decisions.ts';
import { pageEvents } from './window-page-events.ts';
import { ownHome } from './own-home.ts';
import { placedPages } from './places/window.ts';
import { windowSearch } from './search/in-window.ts';
import { Over } from './settings/over.ts';
import { Sidebar } from './sidebar.ts';
import { languageOf } from './strings.ts';
import { localDestination } from './deep-link.ts';
import { isMiraLink } from './own-links.ts';
import { Desk } from './this-mac/desk.ts';
import { Turns } from './turns.ts';
import { decideNavigation, isFirstPartyUrl } from './url-policy.ts';
import { ownColour } from './theme/theme.ts';
import { type PageEvents, WebPage } from './web-page.ts';

export function createAppWindow(options: AppWindowOptions): AppWindow {
  return attachWindow(windowContext(options));
}

export function windowContext(options: AppWindowOptions) {
  const { locale, text, pendingLogin, use, thisMac, notes } = options;
  const { firstStart, lumen, pages: ownPages, settings, pins } = options;
  const { choosing, fold, home, libraries = null, search = null } = options;
  const { hasNews } = options;
  const state = new WindowState(options.initialUrl);
  const place = options.chosen ?? new ChosenPlace(null);
  const way = new WayBack();
  let colour = nativeTheme.shouldUseDarkColors ? '#1d1a22' : '#ffffff';
  const curtain = new Curtain(colour);
  const { window } = curtain;
  const alive = livesWith(window);
  const over = new Over(
    ...([curtain, settings, search?.pages ?? null, ownPages] as const),
    () => focus()
  );
  /** Everything but Settings and the search box, which lie over it. */
  const { stage } = over;
  const isFocused = () => curtain.isFocused() && !over.isOpen;
  const isCovered = () => covers.front !== null || over.isOpen;
  /** The last app chosen before that. It opens as soon as that is known. */
  const hasLumen = lumen !== null || !!ownPages?.has('chat');
  const localLink = (address: string) => localDestination(address, hasLumen);
  if (state.initialUrl) state.early = localLink(state.initialUrl);
  if (state.early) state.initialUrl = undefined;
  /** The screens of this Mac are in front, over any web page. */
  let atDesk = false;
  /** They are, until the web page the person asked for has drawn. */
  let leaving = false;
  /** They come over a web page, which keeps its place until then. */
  let arriving = false;
  /** Lumen or the app's own pages, over whatever is in front. */
  const covers = new Covers(stage, [ownPages, lumen]);
  /** The app's own Home. It is of this Mac or of the account, as chosen. */
  const isAtOwnHome = () => covers.item === 'home';
  const ownHomeHere = ownHome({
    ...{ covers, pages: ownPages, isOn: () => home?.isOn() === true },
    ...{ isHere: () => isHere(), open: () => toOwnHome(true) },
    isOver: () => window.isDestroyed() || state.isChanging,
    isGone: () => window.isDestroyed(),
    isAtDesk: () => atDesk && !leaving && state.signedIn !== null && isHere(),
    desk: () => desk,
    close: () => uncover(),
  });
  /** Our pages for a workspace. Without them, it opens the website. */
  const placed = placedPages({
    ...{ places: options.places, pages: ownPages, isHere: () => isHere() },
    isOver: () => window.isDestroyed() || state.isChanging,
    leaveHome: (go, stay) => ownHomeHere.leave(go, stay),
    show: (at) => toOwnPage(at),
  });
  /** What is in front follows the workspace that the website behind it names. */
  const showsPlace = () => isAtOwnHome() || placed.is(covers.item);
  const pages = new Set<WebPage>();
  /** The page on top. It follows `apps.active` once that page has drawn. */
  let front: WebPage | null = null;
  const turns = new Turns<WebPage>();
  /** The web page needs no account. It isn't the sign-in that has begun. */
  let isGuest = false;
  const picture = new LastLook(stage);

  const active = () => apps.active as WebPage | null;

  const layOut = alive(() => {
    const area = bar.place();
    over.layOut();
    desk.setBounds(arriving ? bar.pageBeside(atStart() ? 0 : 1) : area);
    const page = bar.pageBeside();
    for (const { view } of pages) view.setBounds(page);
    covers.setBounds(area);
    picture.setBounds(page);
  });

  const showPicture = (last: Picture | null) => {
    if (window.isDestroyed()) return;
    if (!last) {
      // The chosen app covers it once it is in front.
      if (!picture.isThere || front !== active()) return;
      picture.remove();
      if (!atDesk && !covers.front) front?.show();
      return;
    }
    if (covers.front || !picture.show(last, bar.pageBeside())) return;
    layOut();
    // Nobody may type or click in the app underneath.
    if (isFocused()) bar.focus();
    front?.hide();
  };

  const showTitle = alive(() => {
    const isWeb = !isLocked() && !atDesk && !covers.front;
    window.setTitle(
      (!isLocked() && covers.item === 'chat' && text.lumen) ||
        (isWeb && front?.contents.getTitle()) ||
        PRODUCT_NAME
    );
  });

  const pageOf = (contents: WebContents) =>
    [...pages].find((page) => page.contents === contents);

  /** The window looks like the page in front. */
  const takeColour = alive((page: WebPage) => {
    colour = page.colour;
    window.setBackgroundColor(colour);
  });

  const placeCover = alive(() => {
    covers.place((view) => bar.bringForward(view));
    if (covers.front) layOut();
  });

  const bringToFront = alive((page: WebPage) => {
    if (page !== active()) return;
    // Nobody sees it, so it must not believe so. `leaveCover` asks again.
    if (covers.front) {
      page.hide();
      // Behind a page of ours it may have brought another workspace.
      if (showsPlace()) showBar();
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
  });

  /** The item of the bar for what is in front now. */
  const marked = (): string | null => {
    if (covers.front) return markOf(covers.item);
    if (atDesk) return desk.item;
    const app = placeOf(front?.url() ?? '')?.app;
    return app ?? (state.signedIn === false ? 'user' : null);
  };

  /** The first page is all there is, until the person has chosen. */
  const atStart = () =>
    state.signedIn === null
      ? !firstStart.isDone
      : desk.isFirst && (atDesk || !front) && !leaving && !covers.front;
  const placeBar = () =>
    bar.slide(atStart(), state.signedIn === false, arriving);

  /** The person has chosen this Mac, or Offline mode leaves nothing else. */
  const isHere = () =>
    state.signedIn === false || place.now === 'mac' || isOn();
  const { choosePlace, isStopped } = offlineRules(place, options.offline);
  const tellPlace = placeTeller(isHere);
  /**
   * What is in front is of this Mac. A page of the website may be visited, and
   * a page that keeps everything here says so with the account chosen, too.
   */
  const showsHere = () =>
    state.signedIn === false ||
    (covers.front
      ? isHere() || (covers.front === ownPages && placed.keeps(covers.item))
      : atDesk && !arriving);
  /** Another library opens with the app that is in front. */
  const pageOnline = () => {
    const isOurs = showsHere() || placed.is(covers.item);
    const item = state.signedIn && isOurs ? marked() : null;
    if (item === 'platform') return START_URL;
    return (
      sameOnline(item, apps.workspace, placed.opens(item)) ?? active()?.url()
    );
  };

  /** `opening` is marked at once; its page follows when it has drawn. */
  const showBar = alive((opening?: string) => {
    const item = opening ?? marked();
    const isHomeHere = isAtOwnHome();
    bar.update({
      active: over.isSettings ? 'settings' : item,
      signedIn: state.signedIn !== false,
      here: showsHere(),
      pins: isHere() ? 'out' : 'in',
      // In another library, Home opens and not the app behind it.
      open: {
        workspace: apps.workspace,
        page: isHomeHere ? START_URL : pageOnline(),
      },
      saves: savesOf(
        !covers.front && desk.asks ? null : item,
        covers.front
          ? placed.saves(isHomeHere, covers.item)
          : atDesk && !leaving
      ),
      leaving: atDesk && leaving,
      hasOwnTop: covers.front
        ? covers.isShown && covers.front === ownPages
        : atDesk && !leaving && !arriving && !desk.asks && !desk.isFirst,
    });
    placeBar();
    tellPlace();
    desk.setInFront(atDesk && !leaving && !covers.front);
    home?.at(apps.workspace, isHomeHere);
    options.places?.at(isHere() ? null : (apps.workspace ?? 'personal'));
    ownHomeHere.place();
  });

  /** Brings the screens of this Mac to the front. */
  const toDesk = alive(() => {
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
  });

  /** Shows the page the person was on, once it has something to show. */
  const resume = () => {
    const next = active();
    if (apps.isWaiting || !next) return;
    void next.drawn().then(() => {
      if (pages.has(next)) next.show();
    });
  };

  /** These need no account, and start with the first click. */
  const toCover = alive((cover: Cover | null, isUnder = false) => {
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
  });

  const toOwnPage = alive((place: string) => {
    if (/^\/chat\b/.test(place) && isStopped('lumen')) return;
    if (isSettingsPlace(place) && !desk.isFirst) return over.open(place);
    if (!desk.isFirst && place === '/chat') bar.showList('chat');
    if (
      !desk.isFirst &&
      state.signedIn &&
      place === '/chat' &&
      ownPages?.has('chat')
    )
      use.opened('lumen', apps.workspace);
    if (!desk.isFirst) ownPages?.go(place);
    toCover(ownPages);
  });

  /** The app's own Home. What lies over it stays there with `isUnder`. */
  const toOwnHome = (isUnder = false) => {
    ownPages?.go('/home');
    toCover(ownPages, isUnder);
  };

  const coverChanged = () => {
    if (ownHomeHere.lost()) return;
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
  const uncover = alive(() => {
    if (!covers.front) return;
    covers.front = null;
    showTitle();
    bar.setWaiting(leaving || apps.isWaiting);
    if (atDesk) {
      placeCover();
      if (isFocused()) desk.focus();
    }
    if (!atDesk || leaving) resume();
  });

  /** Leaves the screens of this Mac, for the last web page or for another. */
  const toWeb = alive((url: string | null, opening?: string) => {
    if (isStopped(opening)) return;
    leaving = true;
    bar.setWaiting(true);
    showBar(opening);
    apps.comeBack(url);
    // Another page comes by itself, once it has drawn.
    resume();
  });

  /** Back to the page of the account, where the person left it. */
  const goOnline = () => {
    leaveCover();
    if (!atDesk) return showBar();
    const page = active();
    toWeb(page ? null : START_URL, placeOf(page?.url() ?? '')?.app);
  };
  const hasBegun = () => active() !== null && !isGuest;
  /** The app whose own page is in front, or the page with all of them. */
  const ownApp = () =>
    covers.front === ownPages &&
    (isAppId(covers.item) || covers.item === 'apps')
      ? covers.item
      : null;
  /** Whoever only signed in is back on the page of this Mac that they had. */
  const comeBack = () => {
    const page = active();
    if (!way.isOn || !state.signedIn || !page || !placeOf(page.url())) return;
    const app = way.take();
    if (!isHere() || covers.front || (atDesk && !leaving)) return;
    toDesk();
    if (app) toOwnPage(`/${app}`);
  };

  /** Only after a click: until then nothing is loaded from the website. */
  const startSignIn = (address?: string) => {
    if (isStopped()) return;
    // Someone who has begun to sign in finds that page as they left it.
    // An app that opens in the browser is no page to sign in on.
    const given = address && isFirstPartyUrl(address) ? address : null;
    way.begins(given !== null, ownApp());
    leaveCover();
    const url = given ?? (hasBegun() ? null : START_URL);
    isGuest = false;
    if (atDesk) toWeb(url, 'user');
    else if (url !== null && state.signedIn === false) openWeb(url, 'user');
  };

  const openSignedOut = (app: BarItem) => {
    if (app === 'user') {
      // The sign-in begins from this Mac, not from a page without an account.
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
  const openWeb = alive((address: string, app?: string, isExact = false) => {
    if (isStopped(app)) return;
    if (hasLumen && isMiraLink(address)) {
      openApp('lumen');
      return;
    }
    if (!isExact && placed.is(app)) return toOwnPage(`/${app}`);
    if (wentOutside(address)) return;
    if (app !== 'user') way.ends();
    leaveCover();
    isGuest = state.signedIn === false && app !== 'user';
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
  });

  const openApp = alive((app: BarItem) => {
    if (isLocked()) return;
    if (isHidden(app)) app = 'apps';
    way.leaves(app === 'user' ? ownApp() : null);
    if (state.signedIn === null) state.early = app;
    if (app === 'lumen') {
      if (lumen) return toCover(lumen);
      if (state.signedIn !== null && ownPages?.has('chat'))
        return toOwnPage('/chat');
      return;
    }
    if (app === 'settings') return toOwnPage(settingsForApp(marked()));
    if (state.signedIn === null) return;
    if (ownHomeHere.isThere(app)) return over.close();
    if (app === 'platform' && state.signedIn && !isHere() && home?.isOn())
      return toOwnHome();
    if (app !== 'chat' && isOwn(app, !isHere()) && ownPages?.has(app))
      return toOwnPage(`/${app}`);
    if (placed.is(app)) return toOwnPage(`/${app}`);
    if (app === 'apps' && ownPages) return toOwnPage('/apps');
    // An app opens in the library that the sidebar names.
    const screen = app === 'mac' ? 'home' : isHere() && OWN_SCREENS[app];
    const address =
      state.signedIn && !screen && isWebItem(app)
        ? barAddress(app, apps.workspace)
        : null;
    // Before anything leaves the front: then the window stays as it is.
    if (address && (isStopped(app) || wentOutside(address))) return;
    leaveCover();
    if (state.signedIn && screen) {
      choosePlace('mac');
      // This Mac opens as it was left, and from the start if it is showing.
      if (app !== 'mac' || (atDesk && !leaving)) desk.show(screen);
      return toDesk();
    }
    if (!state.signedIn) return openSignedOut(app);
    if (address) openWeb(address, app);
  });

  const lumenInFront = () =>
    covers.item === 'lumen' && !over.isOpen && !window.isMinimized();
  const { open: openSearch, stop: stopSearchKey } = windowSearch({
    isOn: () => search?.isOn() === true,
    isReady: () => !desk.isFirst && state.signedIn !== null,
    // Not for a page in another window.
    takes: () => curtain.isFocused() && !over.isSettings && !lumenInFront(),
    turn: () => over.turnSearch(),
  });

  const openPage = (url: string) => {
    if (isStopped()) return;
    // Of the library that is open, somebody wants the website's own Home.
    const isOther = placeOf(url)?.workspace !== (apps.workspace ?? 'personal');
    const isStill = isAtOwnHome() && isHome(url) && isOther;
    // The same app stays, also from the screen of this Mac.
    const app = placeOf(url)?.app;
    const before = covers.front ? covers.item : atDesk && !leaving && desk.item;
    const isOurs = placed.is(app) && app === before;
    openWeb(url);
    if (isStill) toOwnHome();
    if (isOurs) toOwnPage(`/${app}`);
  };
  const bar = new Sidebar({
    ...{ window, stage, fold, choosing, text, locale, libraries, hasNews },
    ...{ moved: () => layOut(), focus: () => focus() },
    folded: () => over.askAgain(),
    choose: (here) =>
      choosePlaceIn(here, {
        ...{ state, place, placed, apps, desk, home, isStopped, showsHere },
        ...{ marked, isAtOwnHome, toOwnHome, goOnline, showBar },
        ...{ openApp, openWeb },
      }),
    openLibrary(url) {
      if (isStopped('online')) return;
      placed.leave(() => {
        place.choose('account');
        openPage(url);
      });
    },
    ...{ hasLumen, hasPages: ownPages !== null },
    topView: () =>
      (covers.front === ownPages && covers.view) || (atDesk ? desk.page : null),
    ...{ pins: () => pins?.all, side: options.side, store: options.store },
    ...{ offline: options.offline, unread: options.unread },
    open: openApp,
    openPage,
    openOwn: ownPages && toOwnPage,
    onHere: options.onHere,
    ...(search && { search: { isOn: search.isOn, open: openSearch } }),
    hover(app) {
      // The website hears nothing of what the person does on this Mac.
      const page = state.signedIn && isHere() ? null : active();
      if (page) apps.hover(page, app ? barAddress(app, apps.workspace) : '');
    },
  });
  const desk = new Desk({
    ...{ mac: thisMac, notes, firstStart, window },
    ...{ pages: ownPages, side: options.side },
    language: languageOf(locale),
    colour: ownColour(),
    isSignedIn: () => state.signedIn !== false,
    signIn: startSignIn,
    openTasks: (at) => toOwnPage(at ? `/tasks/${at}` : '/tasks'),
    openLumen: lumen && (() => toCover(lumen)),
    changed: () => showBar(),
    home: () => ownHomeHere.state(),
  });
  stage.addChildView(desk.view, 0);

  const { opensLumen, coverHome } = websiteLinks({
    ...{ state, home, hasLumen, isHere, toOwnHome, openApp },
    isWanted: (page) => isWanted(page),
  });

  const apply = applyDecision({
    ...{ window, text, pendingLogin, state, pages, isCovered },
    get apps() {
      return apps;
    },
    get atDesk() {
      return atDesk;
    },
  });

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
    state.stays();
    atDesk = false;
    covers.front = null;
    leaving = false;
    apps.stayOn(page);
    bringToFront(page);
    void desk.stayed();
  };

  const events: PageEvents = pageEvents({
    ...{ window, text, state, pages, turns, bar, desk },
    ...{ active, showsPlace, layOut, showBar, showTitle, takeColour },
    ...{ opensLumen, coverHome, isWanted: (page: WebPage) => isWanted(page) },
    ...{ apply, raise, stay, bringToFront, placeCover },
    ...{ closePages, comeBack },
    get apps() {
      return apps;
    },
    get front() {
      return front;
    },
    set front(page) {
      front = page;
    },
    get atDesk() {
      return atDesk;
    },
  });

  const apps = new KeptApps({
    spareMemory,
    ahead: () =>
      state.closing || isQuiet() || window.isDestroyed()
        ? []
        : use.addresses(apps.workspace),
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

  const focus = alive(() => {
    showTitle();
    if (over.isOpen) return curtain.isFocused() && over.focus();
    const shown = covers.front ?? (atDesk ? desk : front?.contents);
    // A click from another app brings the window here, and opens this menu.
    if (isFocused() && !bar.hasMenu) shown?.focus();
  });
  /** Nobody sees a web page while the app's own screens are in front. */
  const isWanted = (page: WebPage) =>
    !isLocked() && apps.isWanted(page) && !isCovered() && (!atDesk || leaving);
  return {
    ...{ options, state, window, curtain, over, covers, apps, bar, desk },
    ...{ pages, turns, place, isHere, isAtOwnHome, isCovered, isWanted },
    ...{ toDesk, toOwnHome, toOwnPage, toWeb, goOnline, comeBack, way },
    ...{ leaveCover, uncover, coverChanged, lumenInFront, closePages },
    ...{ openApp, openWeb, openSearch, openSignedOut, startSignIn },
    ...{ raise, placeCover },
    ...{ marked, layOut, focus, showBar, placeBar, atStart, stopSearchKey },
    ...{ localLink, active, apply, pageOf, stay, choosePlace, placed },
    get leaving() {
      return leaving;
    },
    get atDesk() {
      return atDesk;
    },
    get front() {
      return front;
    },
  };
}
