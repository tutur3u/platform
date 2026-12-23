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
} from 'electron';
import {
  BAR_WIDTH,
  type BarApp,
  barAddress,
  barAppAt,
  isBarApp,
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
import type { PendingLogin } from './oauth.ts';
import { watchSignIn } from './sign-in-watch.ts';
import type { Strings } from './strings.ts';
import {
  blockCode,
  decideNavigation,
  decideWindowOpen,
  type NavigationDecision,
} from './url-policy.ts';
import { type PageEvents, WebPage } from './web-page.ts';

export type AppWindow = {
  window: BaseWindow;
  open(url: string): void;
  openApp(app: BarApp): void;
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

export function createAppWindow({
  locale,
  text,
  pendingLogin,
  use,
  initialUrl = START_URL,
}: {
  locale: string;
  text: Strings;
  pendingLogin: PendingLogin;
  /** Which apps this person opens most. */
  use: AppUse;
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
    // The sign-in pages have the window to themselves.
    const x = front && barAppAt(front.url()) ? BAR_WIDTH : 0;
    bar.view.setBounds({ x: 0, y: 0, width: BAR_WIDTH, height });
    for (const page of pages) {
      const left = page === front ? x : BAR_WIDTH;
      page.view.setBounds({ x: left, y: 0, width: width - left, height });
    }
    picture?.setBounds({
      x: BAR_WIDTH,
      y: 0,
      width: width - BAR_WIDTH,
      height,
    });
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
      front?.show();
      return;
    }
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
    window.setTitle(front?.contents.getTitle() || PRODUCT_NAME);

  const answerTurns = (page: WebPage, inFront: boolean) => {
    for (const answer of turns.get(page) ?? []) answer(inFront);
    turns.delete(page);
  };

  const pageOf = (contents: WebContents) =>
    [...pages].find((page) => page.contents === contents);

  const bringToFront = (page: WebPage) => {
    if (page !== active() || window.isDestroyed()) return;
    front = page;
    // Adding a view again moves it to the top.
    window.contentView.addChildView(page.view);
    removePicture();
    for (const other of pages) if (other !== page) other.hide();
    const place = placeOf(page.url());
    if (isBarApp(place?.app)) use.opened(place.app, apps.workspace);
    if (window.isFocused()) page.contents.focus();
    showTitle();
    answerTurns(page, true);
    layOut();
    showBar();
  };

  /** `opening` is marked at once; its page follows when it has drawn. */
  const showBar = (opening?: string) =>
    bar.update(opening ?? barAppAt(front?.url() ?? ''), colour);

  const openApp = (app: BarApp) => {
    const page = active();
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
    open: openApp,
    hover(app) {
      const page = active();
      if (page) apps.hover(page, app ? barAddress(app, apps.workspace) : '');
    },
  });
  window.contentView.addChildView(bar.view);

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
    if (apps.isWanted(page)) {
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
      if (!apply(page, decision)) return;
      if (page === active()) apps.open(url);
      else page.load(url);
    },
    hover: (page, url) => apps.hover(page, url),
    title: (page) => {
      if (page === front) showTitle();
    },
    colour(value) {
      colour = value;
      window.setBackgroundColor(value);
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
      else if (!closing && wasActive) window.close();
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
      const page = new WebPage({ locale, colour, events, bringToFront });
      pages.add(page);
      // Behind the front page, but in the window: hidden pages do not draw.
      window.contentView.addChildView(page.view, 0);
      layOut();
      return page;
    },
    onWaiting(waiting) {
      front?.setWaiting(waiting);
      bar.setWaiting(waiting);
    },
    onPicture: showPicture,
  });

  const { cookies } = session.fromPartition(SESSION_PARTITION);
  const signIn = watchSignIn({
    read: () => cookies.get({ url: START_URL }),
    onChanging: () => apps.identityUnknown(),
    onSettled(next, previous) {
      // Before the pages of this person load ahead by these counts.
      if (next !== undefined) use.belongsTo(next?.person ?? null);
      apps.identitySettled(next, previous);
    },
  });
  const onCookie = (_event: unknown, cookie: Electron.Cookie) =>
    signIn.changed(cookie);
  cookies.on('changed', onCookie);

  window.on('resize', layOut);
  window.on('focus', () => front?.contents.focus());
  window.on('close', (event) => {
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
    bar.close();
    if (closing) clearTimeout(closing);
    // Closing the pages held the quit back; go on with it.
    if (quitting) app.quit();
  });

  apps.start(initialUrl);
  return {
    window,
    open(url) {
      const page = active();
      if (page && apply(page, decideNavigation(url))) apps.open(url);
    },
    openApp,
    reload: () => active()?.refresh(),
    back() {
      if (!active()?.back()) apps.back();
    },
    forward: () => active()?.forward(),
    isWanted(contents) {
      const page = pageOf(contents);
      return page !== undefined && apps.isWanted(page);
    },
    async inFront(contents) {
      const page = pageOf(contents);
      if (!page || !apps.isWanted(page)) return false;
      if (page === front && page === active()) return true;
      return new Promise((resolve) => {
        turns.set(page, [...(turns.get(page) ?? []), resolve]);
      });
    },
  };
}
