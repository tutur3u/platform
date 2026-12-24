import { totalmem } from 'node:os';
import {
  app,
  BaseWindow,
  dialog,
  ImageView,
  type NativeImage,
  nativeTheme,
  session,
  shell,
  type WebContents,
  type WebContentsView,
} from 'electron';
import {
  BAR_WIDTH,
  type BarItem,
  barAddress,
  barAppAt,
  isBarApp,
  OWN_SCREENS,
} from './app-bar.ts';
import type { AppUse } from './app-use.ts';
import { mayLoadAhead, placeOf } from './app-place.ts';
import { createBarView } from './bar-view.ts';
import {
  BROWSER_SIGN_IN_READY,
  PRODUCT_NAME,
  SESSION_PARTITION,
  START_URL,
} from './config.ts';
import { KeptApps, type Picture } from './kept-apps.ts';
import type { Lumen } from './lumen/lumen.ts';
import type { PendingLogin } from './oauth.ts';
import { watchSignIn } from './sign-in-watch.ts';
import { languageOf, type Strings } from './strings.ts';
import { Desk } from './this-mac/desk.ts';
import type { Notes } from './this-mac/notes.ts';
import type { ThisMac } from './this-mac/this-mac.ts';
import {
  blockCode,
  decideNavigation,
  decideWindowOpen,
  isLabLink,
  type NavigationDecision,
} from './url-policy.ts';
import { type PageEvents, WebPage } from './web-page.ts';

export type AppWindow = {
  window: BaseWindow;
  open(url: string): void;
  openApp(app: BarItem): void;
  /** The screens of this Mac; the menu brings them to the front first. */
  desk(): Desk;
  /** Lumen has another state, or another view. */
  lumenChanged(): void;
  reload(): void;
  back(): void;
  forward(): void;
  /** The person sees this page, or waits for it to open. */
  isWanted(contents: WebContents): boolean;
  /** Resolves once the page is in front; false when it never will be. */
  inFront(contents: WebContents): Promise<boolean>;
};

/** All open apps together may use this share of the computer's memory. */
const MEMORY_SHARE = 1 / 6;
/** A page that never answers must not keep the window open. */
const CLOSE_LIMIT_MS = 3_000;

/** Memory in MB that this app may still use before it closes an app. */
function spareMemory(): number {
  const used = app
    .getAppMetrics()
    .reduce((sum, { memory }) => sum + memory.workingSetSize, 0);
  return (totalmem() * MEMORY_SHARE) / 1024 ** 2 - used / 1024;
}

function openInSystemBrowser(url: string): void {
  shell.openExternal(url).catch(() => {
    console.warn('[navigation] The system browser could not open a link');
  });
}

/** The background of the app's own screens. */
const ownColour = () =>
  nativeTheme.shouldUseDarkColors ? '#18151c' : '#fffbfa';

export function createAppWindow({
  locale,
  text,
  pendingLogin,
  use,
  thisMac,
  notes,
  lumen,
  initialUrl,
}: {
  locale: string;
  text: Strings;
  pendingLogin: PendingLogin;
  /** Which apps this person opens most. */
  use: AppUse;
  thisMac: ThisMac;
  notes: Notes;
  /** Null in an app without it. */
  lumen: Lumen | null;
  /** A link that opened the app. */
  initialUrl?: string;
}): AppWindow {
  let colour = nativeTheme.shouldUseDarkColors ? '#1d1a22' : '#ffffff';
  const window = new BaseWindow({
    title: PRODUCT_NAME,
    width: 1280,
    height: 860,
    minWidth: 480,
    minHeight: 480,
    backgroundColor: colour,
  });
  /** Null until the sign-in cookie has been read. */
  let signedIn: boolean | null = null;
  /** The screens of this Mac are in front, over any web page. */
  let atDesk = false;
  /** They are, until the web page the person asked for has drawn. */
  let leaving = false;
  /** Lumen covers whatever is in front, which stays as it is behind it. */
  let atLumen = false;
  /** Its view, while the window holds it. */
  let lumenView: WebContentsView | null = null;
  /** What was typed in the app's own screens is saved, or may be lost. */
  let ownSaved = false;
  let asking = false;
  const pages = new Set<WebPage>();
  /** The page on top. It follows `apps.active` once that page has drawn. */
  let front: WebPage | null = null;
  /** Answers owed to pages that will be in front soon. */
  const turns = new Map<WebPage, ((inFront: boolean) => void)[]>();
  let closing: NodeJS.Timeout | null = null;
  let quitting = false;
  /** The last look of the app that is loading, over the app being left. */
  let picture: ImageView | null = null;

  const active = () => apps.active as WebPage | null;

  /** Fills the window; pages behind keep the size, so they return in place. */
  const layOut = () => {
    const { width, height } = window.getContentBounds();
    const area = { x: BAR_WIDTH, y: 0, width: width - BAR_WIDTH, height };
    bar.view.setBounds({ x: 0, y: 0, width: BAR_WIDTH, height });
    desk.setBounds(area);
    for (const page of pages) page.view.setBounds(area);
    lumenView?.setBounds(area);
    picture?.setBounds(area);
  };

  const removePicture = () => {
    if (!picture) return;
    window.contentView.removeChildView(picture);
    picture = null;
  };

  const showPicture = (last: Picture | null) => {
    if (window.isDestroyed()) return;
    if (!last) {
      // The chosen app covers it once it is in front.
      if (!picture || front !== active()) return;
      removePicture();
      if (!atDesk && !atLumen) front?.show();
      return;
    }
    if (atLumen) return;
    const image = last as NativeImage;
    const { width, height } = image.getSize();
    const area = window.getContentBounds();
    // The window has another size now, so it would not fit.
    if (width !== area.width - BAR_WIDTH || height !== area.height) return;
    removePicture();
    picture = new ImageView();
    picture.setImage(image);
    window.contentView.addChildView(picture);
    layOut();
    // Nobody may type or click in the app underneath.
    if (window.isFocused()) bar.view.webContents.focus();
    front?.hide();
  };

  const showTitle = () =>
    window.setTitle(
      (!atDesk && !atLumen && front?.contents.getTitle()) || PRODUCT_NAME
    );

  const answerTurns = (page: WebPage, inFront: boolean) => {
    for (const answer of turns.get(page) ?? []) answer(inFront);
    turns.delete(page);
  };

  const pageOf = (contents: WebContents) =>
    [...pages].find((page) => page.contents === contents);

  /** The window and the bar look like the page in front. */
  const takeColour = (page: WebPage) => {
    colour = page.colour;
    window.setBackgroundColor(colour);
  };

  /** On top while the person is there. Else the window lets go of it. */
  const placeLumen = () => {
    const view = atLumen ? (lumen?.view ?? null) : null;
    if (lumenView && lumenView !== view)
      window.contentView.removeChildView(lumenView);
    lumenView = view;
    if (!view) return;
    window.contentView.addChildView(view);
    layOut();
  };

  const bringToFront = (page: WebPage) => {
    if (page !== active() || window.isDestroyed()) return;
    // Nobody sees it, so it must not believe so. `leaveLumen` asks again.
    if (atLumen) return page.hide();
    if (atDesk) {
      if (!leaving) return window.contentView.addChildView(desk.view);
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
    // Adding a view again moves it to the top.
    window.contentView.addChildView(page.view);
    takeColour(page);
    removePicture();
    placeLumen();
    for (const other of pages) if (other !== page) other.hide();
    const place = placeOf(page.url());
    if (isBarApp(place?.app)) use.opened(place.app, apps.workspace);
    if (window.isFocused()) page.contents.focus();
    showTitle();
    answerTurns(page, true);
    layOut();
    bar.setWaiting(apps.isWaiting);
    showBar();
  };

  /** The item of the bar for what is in front now. */
  const marked = (): string | null => {
    if (atLumen) return 'lumen';
    if (!atDesk) {
      const app = barAppAt(front?.url() ?? '');
      return app ?? (signedIn === false ? 'user' : null);
    }
    if (desk.wanted) return desk.wanted;
    if (signedIn) return 'mac';
    return desk.screen === 'home' ? 'platform' : desk.screen;
  };

  /** `opening` is marked at once; its page follows when it has drawn. */
  const showBar = (opening?: string) =>
    bar.update(
      opening ?? marked(),
      atDesk || atLumen ? ownColour() : colour,
      signedIn !== false
    );

  /** Brings the screens of this Mac to the front. */
  const toDesk = () => {
    leaving = false;
    bar.setWaiting(false);
    apps.leave();
    if (atDesk) {
      removePicture();
      placeLumen();
    } else {
      atDesk = true;
      window.contentView.addChildView(desk.view, 0);
      void desk.drawn().then(() => {
        if (!atDesk || leaving || window.isDestroyed()) return;
        window.contentView.addChildView(desk.view);
        removePicture();
        placeLumen();
        for (const page of pages) page.hide();
        if (window.isFocused() && !atLumen) desk.focus();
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

  /** Lumen needs no account, and starts with the first click. */
  const toLumen = () => {
    if (!lumen) return;
    atLumen = true;
    void lumen.open();
    lumen.setColour(ownColour());
    lumenChanged();
    removePicture();
    // A page that is still arriving is hidden by `bringToFront`.
    for (const page of pages) page.hide();
    if (window.isFocused()) lumen.focus();
    showTitle();
    showBar();
  };

  const lumenChanged = () => {
    if (!atLumen || window.isDestroyed()) return;
    const before = lumenView;
    placeLumen();
    if (lumenView !== before && window.isFocused()) lumen?.focus();
    bar.setWaiting(lumen?.state === 'starting');
  };

  /** Back to what was in front. It covers Lumen once it has drawn. */
  const leaveLumen = () => {
    if (!atLumen) return;
    atLumen = false;
    bar.setWaiting(leaving || apps.isWaiting);
    if (atDesk) {
      placeLumen();
      if (window.isFocused()) desk.focus();
    }
    if (!atDesk || leaving) resume();
  };

  /** Leaves the screens of this Mac, for the last web page or for another. */
  const toWeb = (url: string | null, opening?: string) => {
    leaving = true;
    bar.setWaiting(true);
    showBar(opening);
    if (url !== null) apps.open(url);
    // Another page comes by itself, once it has drawn.
    resume();
  };

  /** Only after a click: until then nothing is loaded from the website. */
  const startSignIn = (address?: string) => {
    if (!atDesk) return;
    // Someone who has begun to sign in finds that page as they left it.
    toWeb(address ?? (active() ? null : START_URL), 'user');
  };

  const openSignedOut = (app: BarItem) => {
    if (app === 'user') return startSignIn();
    const screen = isBarApp(app) ? OWN_SCREENS[app] : 'home';
    if (screen) desk.show(screen);
    else if (isBarApp(app))
      desk.askToSignIn(app, text[app], barAddress(app, null));
    toDesk();
  };

  const openApp = (app: BarItem) => {
    if (app === 'lumen') return toLumen();
    if (signedIn === null) return;
    leaveLumen();
    if (app === 'mac' && signedIn) {
      // Again from the start only if it is showing already.
      if (atDesk && !leaving) desk.show('home');
      return toDesk();
    }
    if (!signedIn) return openSignedOut(app);
    if (!isBarApp(app)) return;
    const page = active();
    if (atDesk) {
      const isOpen = page && barAppAt(page.url()) === app;
      return toWeb(isOpen ? null : barAddress(app, apps.workspace), app);
    }
    if (!page) return;
    // Typing goes on in the page, not in the bar.
    if (window.isFocused()) front?.contents.focus();
    if (barAppAt(page.url()) === app) {
      // Back to where the person is, over an app still loading.
      apps.stayOn(page);
      showBar();
      return;
    }
    showBar(app);
    apps.open(barAddress(app, apps.workspace));
  };

  const bar = createBarView({
    text,
    locale,
    hasLumen: lumen !== null,
    open: openApp,
    hover(app) {
      const page = active();
      if (page) apps.hover(page, app ? barAddress(app, apps.workspace) : '');
    },
  });
  window.contentView.addChildView(bar.view);
  const desk = new Desk({
    mac: thisMac,
    notes,
    language: languageOf(locale),
    colour: ownColour(),
    window,
    isSignedIn: () => signedIn !== false,
    signIn: startSignIn,
    changed: () => showBar(),
  });
  window.contentView.addChildView(desk.view, 0);

  /** The reload clears the pressed button, so the email field works again. */
  const suggestEmailCode = (page: WebPage) =>
    void dialog
      .showMessageBox(window, {
        type: 'info',
        message: text.browserSignInTitle,
        detail: text.browserSignInBody,
      })
      .then(
        () => {
          if (pages.has(page)) page.refresh();
        },
        () => {}
      );

  /** A link of our website to Lumen. In an app without it, it is a page. */
  const opensLumen = (page: WebPage, url: string): boolean => {
    if (!lumen || !isLabLink(url)) return false;
    if (isWanted(page)) toLumen();
    return true;
  };

  const confirmLeaving = () =>
    dialog.showMessageBoxSync(window, {
      type: 'warning',
      message: text.unsavedTitle,
      detail: text.unsavedBody,
      buttons: [text.stay, text.leave],
      defaultId: 0,
      cancelId: 0,
    }) === 1;

  /** Runs a decision; true when the navigation may continue in the window. */
  const apply = (page: WebPage, decision: NavigationDecision): boolean => {
    if (decision.action === 'allow') return true;
    // Nobody asked for what a page in the background wants to open.
    if (apps.isWanted(page) && !atLumen) {
      if (decision.action === 'external') openInSystemBrowser(decision.url);
      else if (decision.action === 'oauth' && !BROWSER_SIGN_IN_READY)
        suggestEmailCode(page);
      else if (decision.action === 'oauth') {
        pendingLogin.start(decision.handoff.completionUrl);
        openInSystemBrowser(decision.handoff.browserUrl);
      } else
        console.warn(`[navigation] Blocked: ${blockCode(decision.reason)}`);
    }
    return false;
  };

  const events: PageEvents = {
    arrived(page, newDocument) {
      apps.arrived(page, newDocument);
      if (page !== front) return;
      layOut();
      showBar();
    },
    mayNavigate(page, url) {
      const ask = page.askBeforeLeaving;
      page.askBeforeLeaving = false;
      if (opensLumen(page, url)) return false;
      if (!apply(page, decideNavigation(url)) || apps.navigate(page, url))
        return false;
      return !ask || confirmLeaving();
    },
    mayRedirect(page, url) {
      if (apply(page, decideNavigation(url))) return true;
      apps.drop(page);
      showBar();
      return false;
    },
    popup(page, url, referrerUrl) {
      const decision = decideWindowOpen({
        url,
        referrerUrl,
        frameOrigins: page.contents.mainFrame.framesInSubtree.map(
          (frame) => frame.origin
        ),
      });
      // Only for a frame of ours; a foreign one gets no further than here.
      if (!apply(page, decision) || opensLumen(page, url)) return;
      if (page === active()) apps.open(url);
      else page.load(url);
    },
    hover: (page, url) => apps.hover(page, url),
    title: (page) => {
      if (page === front) showTitle();
    },
    colour(page) {
      // Any other page brings its colour along when it comes to the front.
      if (page !== front) return;
      takeColour(page);
      showBar();
    },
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
        const leave = confirmLeaving();
        const next = active();
        if (!leave) stay(page);
        else if (next) bringToFront(next);
        placeLumen();
        return leave;
      }
      // Another app opens beside this page. mayNavigate asks if that was wrong.
      if (!closing && apps.staysOpen(page, page.linkUrl())) {
        page.askBeforeLeaving = true;
        return true;
      }
      if (closing) {
        clearTimeout(closing);
        raise(page);
      }
      const leave = confirmLeaving();
      if (!leave) showBar();
      if (closing && !leave) stay(page);
      else if (closing) closing = setTimeout(closePages, CLOSE_LIMIT_MS);
      return leave;
    },
    closed(page) {
      const wasActive = page === active();
      pages.delete(page);
      apps.closed(page);
      if (page === front) front = null;
      answerTurns(page, false);
      if (window.isDestroyed()) return;
      if (closing && pages.size === 0) window.destroy();
      else if (!closing && wasActive && !atDesk) window.close();
    },
  };

  /** Shows the page a question is about. */
  const raise = (page: WebPage) => {
    page.view.setVisible(true);
    window.contentView.addChildView(page.view);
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
    atLumen = false;
    leaving = false;
    apps.stayOn(page);
    bringToFront(page);
  };

  const apps = new KeptApps({
    spareMemory,
    ahead: () =>
      closing || window.isDestroyed()
        ? []
        : use
            .mostUsed(apps.workspace)
            .map((app) => barAddress(app, apps.workspace)),
    mayLoadAhead: (place) =>
      mayLoadAhead(place, use.visited(place.app, place.workspace)),
    createPage() {
      const page = new WebPage({
        locale,
        hasLumen: lumen !== null,
        colour,
        events,
        bringToFront,
      });
      pages.add(page);
      // Behind the front page, but in the window: hidden pages do not draw.
      window.contentView.addChildView(page.view, 0);
      layOut();
      return page;
    },
    onWaiting(waiting) {
      front?.setWaiting(waiting);
      if (!atLumen) bar.setWaiting(waiting);
    },
    onPicture: showPicture,
  });

  const { cookies } = session.fromPartition(SESSION_PARTITION);
  const signIn = watchSignIn({
    read: () => cookies.get({ url: START_URL }),
    onChanging: () => apps.identityUnknown(),
    onSettled(next, previous) {
      if (window.isDestroyed()) return;
      // Before the pages of this person load ahead by these counts.
      if (next !== undefined) use.belongsTo(next?.person ?? null);
      const isFirst = signedIn === null;
      // A sign-in that can't be read is still somebody's.
      signedIn = next !== null;
      if (next === null && previous) {
        apps.clear();
        toDesk();
      }
      apps.identitySettled(next, previous);
      // Someone who just signed in needs no page that asks for it.
      if (!isFirst) return desk.show(desk.screen);
      if (signedIn) apps.start(initialUrl ?? START_URL);
      else if (initialUrl) askToSignIn(initialUrl);
      else openSignedOut('platform');
    },
  });
  const onCookie = (_event: unknown, cookie: Electron.Cookie) =>
    signIn.changed(cookie);
  cookies.on('changed', onCookie);

  /** A link from elsewhere: the person decides whether to sign in for it. */
  const askToSignIn = (url: string) => {
    const app = placeOf(url)?.app;
    const name = isBarApp(app) ? app : null;
    desk.askToSignIn(name, name ? text[name] : '', url);
    toDesk();
  };

  /** Lumen asks before the web pages do, and stops only with the window. */
  const saveOwn = async () => {
    asking = true;
    const saved = (await desk.save()) || confirmLeaving();
    // A fault in Lumen must not keep the window open for ever.
    ownSaved = saved && (!lumen || (await lumen.mayClose().catch(() => true)));
    asking = false;
    if (window.isDestroyed()) return;
    if (ownSaved) window.close();
    else quitting = false;
  };

  window.on('resize', layOut);
  window.on('focus', () => {
    if (atLumen) lumen?.focus();
    else if (atDesk) desk.focus();
    else front?.contents.focus();
  });
  const onTheme = () => {
    desk.setColour(ownColour());
    lumen?.setColour(ownColour());
    showBar();
  };
  nativeTheme.on('updated', onTheme);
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
  const onQuit = () => {
    quitting = true;
  };
  app.on('before-quit', onQuit);
  window.on('closed', () => {
    apps.stop();
    cookies.removeListener('changed', onCookie);
    app.removeListener('before-quit', onQuit);
    nativeTheme.removeListener('updated', onTheme);
    bar.close();
    desk.close();
    if (closing) clearTimeout(closing);
    // Closing the pages held the quit back; go on with it.
    if (quitting) app.quit();
  });

  layOut();
  /** Nobody sees a web page while the app's own screens are in front. */
  const isWanted = (page: WebPage) =>
    apps.isWanted(page) && !atLumen && (!atDesk || leaving);
  return {
    window,
    open(url) {
      leaveLumen();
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
    desk() {
      if (signedIn !== null) {
        leaveLumen();
        toDesk();
      }
      return desk;
    },
    lumenChanged,
    reload() {
      if (atLumen) return;
      if (atDesk) void desk.refresh();
      else active()?.refresh();
    },
    back() {
      if (atLumen) {
        leaveLumen();
        return showBar();
      }
      const page = active();
      if (!atDesk) {
        if (!page?.back()) apps.back();
      } else if (page) toWeb(null, barAppAt(page.url()) ?? undefined);
    },
    forward: () => {
      if (!atDesk && !atLumen) active()?.forward();
    },
    isWanted(contents) {
      const page = pageOf(contents);
      return page !== undefined && isWanted(page);
    },
    async inFront(contents) {
      const page = pageOf(contents);
      if (!page || !isWanted(page)) return false;
      if (!atDesk && page === front && page === active()) return true;
      return new Promise((resolve) => {
        turns.set(page, [...(turns.get(page) ?? []), resolve]);
      });
    },
  };
}
