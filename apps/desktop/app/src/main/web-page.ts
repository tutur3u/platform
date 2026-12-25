import { fileURLToPath } from 'node:url';
import { type WebContents, WebContentsView } from 'electron';
import { drawnBeside } from './app-bar.ts';
import { SESSION_PARTITION } from './config.ts';
import type { AppPage, Picture } from './kept-apps.ts';
import {
  offlinePageUrl,
  retryTarget,
  shouldShowOfflinePage,
} from './offline.ts';
import { cssColour } from './page-colour.ts';

/** A page that never reports a drawing is shown after this long. */
const DRAWN_LIMIT_MS = 10_000;
/** A page loading ahead has this long before the next one starts. */
const LOADED_LIMIT_MS = 15_000;
/** A page that comes back has this long to draw a new frame. */
const SHOWN_LIMIT_MS = 100;
/** A page that must make room does not wait longer for its picture. */
const PICTURE_LIMIT_MS = 1_000;

export type PageEvents = {
  /** Another document or address is showing. */
  arrived(page: WebPage, newDocument: boolean): void;
  /** The page asks to leave; false keeps it where it is. */
  mayNavigate(page: WebPage, url: string): boolean;
  /** The server sent a load on to another address; false stops it. */
  mayRedirect(page: WebPage, url: string): boolean;
  popup(page: WebPage, url: string, referrerUrl: string): void;
  hover(page: WebPage, url: string): void;
  title(page: WebPage): void;
  /** The page has told its colour, now in `page.colour`. */
  colour(page: WebPage): void;
  /** The page could not load, or its process ended. False: do not show why. */
  failed(page: WebPage): boolean;
  /** The page holds unsaved text. True leaves it anyway. */
  mayDiscard(page: WebPage): boolean;
  closed(page: WebPage): void;
};

/** One web page inside the window. */
export class WebPage implements AppPage {
  readonly view: WebContentsView;
  /** Kept here because a view loses its contents when the page closes. */
  readonly contents: WebContents;
  /** The page's own colour, for what the app draws around it. */
  colour: string;
  /** The page has unsaved text and was let go before its target was known. */
  askBeforeLeaving = false;
  readonly #events: PageEvents;
  readonly #bringToFront: (page: WebPage) => void;
  readonly #locale: string;
  readonly #hasLumen: boolean;
  /** The link under the pointer or the keyboard focus. */
  #hoveredUrl = '';
  /** The app moves the page: reload, history, menu. No link was clicked. */
  #moving = false;
  /** The address shown or being opened; an offline page keeps its own out. */
  #address = '';
  /** Set while the offline page is showing. */
  #retryUrl: string | null = null;
  /** Unsaved text must go too, because the page belongs to someone else. */
  #discard = false;
  /** The page was asked to close and has not answered. */
  #closing = false;
  #settleDrawn = () => {};
  #startDrawnLimit = () => {};
  #drawn: Promise<void> = Promise.resolve();
  #settleLoaded = () => {};

  constructor(options: {
    locale: string;
    hasLumen: boolean;
    colour: string;
    events: PageEvents;
    bringToFront(page: WebPage): void;
  }) {
    this.#locale = options.locale;
    this.#hasLumen = options.hasLumen;
    this.#events = options.events;
    this.#bringToFront = options.bringToFront;
    this.view = new WebContentsView({
      webPreferences: {
        partition: SESSION_PARTITION,
        preload: fileURLToPath(
          new URL('../preload/preload.cjs', import.meta.url)
        ),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        // A page loading out of sight must not take the keyboard.
        focusOnNavigation: false,
        // A page writes no file by itself: it hands over a download instead,
        // and the app asks where that goes.
        disableBlinkFeatures: 'FileSystemAccessLocal',
      },
    });
    this.contents = this.view.webContents;
    this.colour = options.colour;
    this.view.setBackgroundColor(options.colour);
    // Calls use the public address only, never the other networks of this Mac.
    this.contents.setWebRTCIPHandlingPolicy('default_public_interface_only');
    this.#listen();
  }

  url(): string {
    return this.#address;
  }

  /** The link the page is leaving for, or '' when the app moves the page. */
  linkUrl(): string {
    return this.#moving ? '' : this.#hoveredUrl;
  }

  load(url: string): void {
    this.#address = url;
    this.#moving = true;
    this.#expectDrawing();
    this.#open(url);
  }

  reload(): void {
    this.#discard = true;
    this.refresh();
  }

  /** The person asked for it, so unsaved text is asked about first. */
  refresh(): void {
    if (this.#retryUrl) return this.load(this.#retryUrl);
    this.#moving = true;
    this.contents.reload();
  }

  /** False when the page has no earlier address. */
  back(): boolean {
    const { navigationHistory } = this.contents;
    if (!navigationHistory.canGoBack()) return false;
    this.#moving = true;
    navigationHistory.goBack();
    return true;
  }

  forward(): void {
    const { navigationHistory } = this.contents;
    if (!navigationHistory.canGoForward()) return;
    this.#moving = true;
    navigationHistory.goForward();
  }

  drawn(): Promise<void> {
    // A hidden page never draws.
    this.view.setVisible(true);
    this.contents.setAudioMuted(false);
    this.#startDrawnLimit();
    return this.#drawn;
  }

  loadHidden(url: string): Promise<void> {
    // Before the load, so the page never believes that someone sees it.
    this.view.setVisible(false);
    this.contents.setAudioMuted(true);
    const loaded = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, LOADED_LIMIT_MS);
      this.#settleLoaded = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    this.load(url);
    return loaded;
  }

  hide(): void {
    if (!this.contents.isDestroyed()) this.view.setVisible(false);
  }

  async picture(): Promise<Picture | null> {
    const late = new Promise<null>((resolve) =>
      setTimeout(resolve, PICTURE_LIMIT_MS, null)
    );
    const taken = this.contents.capturePage(undefined, { stayHidden: true });
    const image = await Promise.race([taken, late]);
    return image?.isEmpty() ? null : image;
  }

  show(): void {
    this.#closing = false;
    this.view.setVisible(true);
    // Its last picture may be gone, so let it draw before it covers the other.
    const timer = setTimeout(() => finish(), SHOWN_LIMIT_MS);
    const finish = (_event?: unknown, colour?: unknown) => {
      clearTimeout(timer);
      if (this.contents.isDestroyed()) return;
      // Light may have become dark while another app was in front.
      this.#takeColour(colour);
      this.contents.ipc.removeListener('page:shown', finish);
      this.#bringToFront(this);
    };
    this.contents.ipc.once('page:shown', finish);
    this.contents.send('page:show');
  }

  close(): void {
    if (!this.contents.isDestroyed()) this.contents.close();
  }

  closeIfSaved(): void {
    // Asking twice would close the page whatever the answer is.
    if (this.#closing || this.contents.isDestroyed()) return;
    // Nothing has loaded yet, so there is nothing to lose.
    if (!this.contents.getURL()) return this.contents.close();
    // Chromium closes a page that is too busy to answer for a second, unsaved
    // text included. So the page first tells that it can answer.
    this.#closing = true;
    this.contents.send('page:answer');
  }

  setWaiting(waiting: boolean): void {
    if (!this.contents.isDestroyed())
      this.contents.send('page:waiting', waiting);
  }

  // A failed load reaches did-fail-load; its promise carries nothing more.
  #open(url: string): void {
    void this.contents.loadURL(url).catch(() => {
      const { contents } = this;
      // Stopped to keep unsaved text: the page is still where it was.
      if (!contents.isDestroyed() && !contents.isLoadingMainFrame())
        this.#address = this.#retryUrl ?? contents.getURL();
    });
  }

  #expectDrawing(): void {
    this.#settleDrawn();
    this.#drawn = new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      this.#settleDrawn = () => {
        clearTimeout(timer);
        resolve();
      };
      // A page loaded ahead draws only once someone wants to see it.
      this.#startDrawnLimit = () => {
        timer ??= setTimeout(resolve, DRAWN_LIMIT_MS);
      };
    });
  }

  #takeColour(value: unknown): void {
    const colour = cssColour(value);
    if (!colour) return;
    this.colour = colour;
    this.view.setBackgroundColor(colour);
    this.#events.colour(this);
  }

  #moved(url: string, newDocument: boolean): void {
    if (url.startsWith('data:')) return;
    this.#address = url;
    this.#events.arrived(this, newDocument);
  }

  #listen(): void {
    const { contents } = this;
    const events = this.#events;
    contents.on('will-navigate', (event) => {
      if (!events.mayNavigate(this, event.url)) event.preventDefault();
    });
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame && !events.mayRedirect(this, event.url))
        event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    // The app has one window: first-party popups open in it.
    contents.setWindowOpenHandler(({ url, referrer }) => {
      events.popup(this, url, referrer.url);
      return { action: 'deny' };
    });
    contents.on('update-target-url', (_event, url) => {
      this.#hoveredUrl = url;
      events.hover(this, url);
    });
    // Unsaved text has been asked about by now.
    contents.on('did-start-navigation', ({ isMainFrame }) => {
      if (isMainFrame) this.#moving = false;
    });
    contents.on('did-navigate', (_event, url) => {
      if (!url.startsWith('data:')) this.#retryUrl = null;
      this.#discard = false;
      // The document that was asked is gone, and nobody has typed in this one.
      if (this.#closing) return contents.close();
      this.#moved(url, true);
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      contents.send('page:beside', drawnBeside(url, this.#hasLumen));
      this.#moved(url, false);
    });
    contents.on(
      'did-fail-load',
      (_event, errorCode, _description, failedUrl, isMainFrame) => {
        if (!shouldShowOfflinePage({ errorCode, isMainFrame })) return;
        if (!events.failed(this)) return;
        this.#retryUrl = retryTarget(failedUrl);
        this.#open(offlinePageUrl(failedUrl, this.#locale));
      }
    );
    contents.on('render-process-gone', () => void events.failed(this));
    contents.on('will-prevent-unload', (event) => {
      if (this.#discard || events.mayDiscard(this)) event.preventDefault();
      this.#moving = false;
      this.#closing = false;
    });
    contents.on('page-title-updated', () => events.title(this));
    contents.on('did-stop-loading', () => this.#settleLoaded());
    contents.on('destroyed', () => {
      this.#settleDrawn();
      this.#settleLoaded();
      events.closed(this);
    });
    // Asked before the page paints, so its first picture is right already.
    contents.ipc.on('page:beside', (event, url: unknown) => {
      event.returnValue =
        typeof url === 'string' ? drawnBeside(url, this.#hasLumen) : '';
    });
    contents.ipc.on('page:answering', () => {
      if (this.#closing) contents.close({ waitForBeforeUnload: true });
    });
    contents.ipc.on('page:drawn', (_event, value: unknown) => {
      this.#takeColour(value);
      // A sign-in step on the way to the app is not worth showing.
      if (!pathOf(this.#address).endsWith('/verify-token')) this.#settleDrawn();
    });
  }
}

function pathOf(raw: string): string {
  return URL.canParse(raw) ? new URL(raw).pathname : '';
}
