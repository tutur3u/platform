import { fileURLToPath } from 'node:url';
import { BrowserWindow, dialog, shell, type WebContents } from 'electron';
import {
  BROWSER_SIGN_IN_READY,
  PRODUCT_NAME,
  SESSION_PARTITION,
  START_URL,
} from './config.ts';
import type { PendingLogin } from './oauth.ts';
import {
  offlinePageUrl,
  retryTarget,
  shouldShowOfflinePage,
} from './offline.ts';
import type { Strings } from './strings.ts';
import {
  blockCode,
  decideNavigation,
  decideWindowOpen,
  type NavigationDecision,
} from './url-policy.ts';

export type AppWindow = {
  window: BrowserWindow;
  open(url: string): void;
  reload(): void;
};

function openInSystemBrowser(url: string): void {
  shell.openExternal(url).catch(() => {
    console.warn('[navigation] The system browser could not open a link');
  });
}

export function createAppWindow({
  locale,
  text,
  pendingLogin,
  initialUrl = START_URL,
}: {
  locale: string;
  text: Strings;
  pendingLogin: PendingLogin;
  initialUrl?: string;
}): AppWindow {
  const window = new BrowserWindow({
    title: PRODUCT_NAME,
    width: 1280,
    height: 860,
    minWidth: 480,
    minHeight: 480,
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
    },
  });
  const contents: WebContents = window.webContents;
  /** Set while the offline page is showing. */
  let retryUrl: string | null = null;

  // A failed load reaches did-fail-load; its promise carries nothing more.
  const load = (url: string) => void contents.loadURL(url).catch(() => {});

  /** The reload clears the pressed button, so the email field works again. */
  const suggestEmailCode = () =>
    void dialog
      .showMessageBox(window, {
        type: 'info',
        message: text.browserSignInTitle,
        detail: text.browserSignInBody,
      })
      .then(
        () => {
          if (!contents.isDestroyed()) contents.reload();
        },
        () => {}
      );

  /** Runs a decision; true when the navigation may continue in the window. */
  const apply = (decision: NavigationDecision): boolean => {
    if (decision.action === 'allow') return true;
    if (decision.action === 'external') openInSystemBrowser(decision.url);
    else if (decision.action === 'oauth' && !BROWSER_SIGN_IN_READY)
      suggestEmailCode();
    else if (decision.action === 'oauth') {
      pendingLogin.start(decision.handoff.completionUrl);
      openInSystemBrowser(decision.handoff.browserUrl);
    } else console.warn(`[navigation] Blocked: ${blockCode(decision.reason)}`);
    return false;
  };
  const route = (url: string): boolean => apply(decideNavigation(url));

  contents.on('will-navigate', (event) => {
    if (!route(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame && !route(event.url)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  // The app has one window: first-party popups open in it.
  contents.setWindowOpenHandler(({ url, referrer }) => {
    const decision = decideWindowOpen({
      url,
      referrerUrl: referrer.url,
      frameOrigins: contents.mainFrame.framesInSubtree.map(
        (frame) => frame.origin
      ),
    });
    if (apply(decision)) load(url);
    return { action: 'deny' };
  });

  contents.on(
    'did-fail-load',
    (_event, errorCode, _description, failedUrl, isMainFrame) => {
      if (!shouldShowOfflinePage({ errorCode, isMainFrame })) return;
      retryUrl = retryTarget(failedUrl);
      load(offlinePageUrl(failedUrl, locale));
    }
  );
  contents.on('did-navigate', (_event, url) => {
    if (!url.startsWith('data:')) retryUrl = null;
  });

  load(initialUrl);
  return {
    window,
    open(url) {
      if (route(url)) load(url);
    },
    reload() {
      if (retryUrl) load(retryUrl);
      else contents.reload();
    },
  };
}
