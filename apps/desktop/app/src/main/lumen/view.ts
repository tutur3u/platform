import { fileURLToPath } from 'node:url';
import {
  type Session as BrowserSession,
  session,
  type WebContents,
  WebContentsView,
} from 'electron';
import { saveDownload } from '../downloads.ts';
import type { Session } from './engine.ts';
import { LOOK_STYLE, takeLook } from './look.ts';
import { LUMEN_STYLE } from './text.ts';

/** Lumen's own. The website's pages run in another session. */
export const LUMEN_PARTITION = 'persist:lumen';
/** For a time that leaves nothing behind. This one is only in memory. */
export const PASSING_PARTITION = 'lumen-samples';

/** It would look for other Lumens on this computer and name their folders. */
const NEVER_ASKED = '/api/other-data';
/**
 * Lumen's page takes a request that is cut off for an engine that is gone, and
 * says so. These two get an ordinary answer from the engine instead: one that
 * holds no list of folders, and one that says there is no such address.
 */
const NO_LIST = '/api/meta';
const NOWHERE = '/api/not-here';

/** Only this address may load, and only while its engine runs. */
let origin: string | null = null;
let own: WebContents | null = null;
/** Whether the page may change something now. */
let maySend: (path: string) => boolean | Promise<boolean> = () => false;
let isPassing = false;

/** Pages and requests: the engine's exact address and nothing else. */
export function isEngineUrl(raw: string, at = origin): boolean {
  if (!at || !URL.canParse(raw)) return false;
  const url = new URL(raw);
  return (
    url.protocol === 'http:' &&
    url.origin === at &&
    !url.username &&
    !url.password
  );
}

/** Links that open in the person's own browser. */
export function isOutsideLink(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const url = new URL(raw);
  return url.protocol === 'https:' && !url.username && !url.password;
}

/** What the page made itself, such as an export. */
const isMadeHere = (url: string) =>
  origin !== null && url.startsWith(`blob:${origin}/`);

/** The page that the app writes; the app alone names its address. */
let message = '';

async function answerTo(
  url: string,
  method: string,
  resourceType: string
): Promise<{ cancel?: boolean; redirectURL?: string }> {
  if (isMadeHere(url)) return {};
  if (resourceType === 'mainFrame' && url === message) return {};
  if (!isEngineUrl(url)) return { cancel: true };
  const { origin: at, pathname } = new URL(url);
  if (pathname === NEVER_ASKED) return { redirectURL: at + NO_LIST };
  if (method === 'GET' || method === 'HEAD' || pathname === NOWHERE) return {};
  if (await maySend(pathname)) return {};
  // Among samples a no is ordinary. Elsewhere something is wrong with the app,
  // and then nothing of the request may go anywhere.
  return isPassing ? { redirectURL: at + NOWHERE } : { cancel: true };
}

const prepared = new Set<string>();
function ownSession(partition: string): BrowserSession {
  const lumen = session.fromPartition(partition, { cache: false });
  if (prepared.has(partition)) return lumen;
  lumen.setPermissionCheckHandler(() => false);
  lumen.setDevicePermissionHandler(() => false);
  // Copying to the clipboard is all that Lumen may do. Chromium asks for it
  // under this name only after a click or a key. No microphone, no camera.
  lumen.setPermissionRequestHandler((contents, name, answer, details) =>
    answer(
      name === 'clipboard-sanitized-write' &&
        contents === own &&
        details.isMainFrame &&
        isEngineUrl(details.requestingUrl)
    )
  );
  lumen.on('will-download', (event, item) => {
    if (isMadeHere(item.getURL())) saveDownload(event, item);
    else event.preventDefault();
  });
  lumen.webRequest.onBeforeRequest(({ url, method, resourceType }, answer) => {
    answerTo(url, method, resourceType).then(answer, () =>
      answer({ cancel: true })
    );
  });
  prepared.add(partition);
  return lumen;
}

const CLEAR_LIMIT_MS = 10_000;
/**
 * Lumen's page keeps looks, layouts and a few defaults in the browser as well,
 * and adds to the open data what that lacks. So what was chosen in an empty
 * Lumen here would get into a copy. The engine's port can have changed, so this
 * clears every address in here. False: something of it may still be there. Then
 * the copy must not open, because it could send words to a model chosen here.
 */
export async function forgetChoices(): Promise<boolean> {
  let late: NodeJS.Timeout | undefined;
  try {
    const lumen = ownSession(LUMEN_PARTITION);
    const limit = new Promise((_, reject) => {
      late = setTimeout(reject, CLEAR_LIMIT_MS, new Error('No end in time'));
    });
    const work = lumen.clearStorageData({ storages: ['localstorage'] });
    await Promise.race([work, limit]);
    // A sudden end of the app would otherwise bring them back.
    lumen.flushStorageData();
    return true;
  } catch {
    console.warn('[lumen] Choices from before the copy could not be cleared');
    return false;
  } finally {
    clearTimeout(late);
  }
}

export type LumenView = {
  view: WebContentsView;
  /** Nothing of it stays. */
  readonly passing: boolean;
  /** Shows a page of the app itself. */
  showMessage(url: string): void;
  /** False if the engine's page did not load. */
  showLumen(session: Session): Promise<boolean>;
  /** Asks the page. Null when it does not answer in time. */
  ask(code: string): Promise<unknown>;
  /** Resolves when nothing of a passing page is left in memory. */
  close(): Promise<void>;
};

/** A page that hangs must not keep the app open. */
const PAGE_LIMIT_MS = 2_000;

export function createLumenView(options: {
  colour: string;
  passing: boolean;
  /** Whether the page may change something at this address of the engine. */
  maySend(path: string): boolean | Promise<boolean>;
  /** The page has text that is not saved. True: leave it anyway. */
  leaves(): boolean;
  openLink(url: string): void;
  /** The button on a page of the app. */
  again(): void;
  /** The page is gone. */
  lost(): void;
}): LumenView {
  const view = new WebContentsView({
    webPreferences: {
      session: ownSession(
        options.passing ? PASSING_PARTITION : LUMEN_PARTITION
      ),
      preload: fileURLToPath(
        new URL('../../preload/lumen.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      // It could load a dictionary from elsewhere.
      spellcheck: false,
      focusOnNavigation: false,
      // The page writes no file by itself: it hands over a download instead,
      // and the app asks where that goes.
      disableBlinkFeatures: 'FileSystemAccessLocal',
      // <link rel=dns-prefetch> ignores every other rule. This stops it.
      additionalArguments: ['--blink-settings=dnsPrefetchingEnabled=false'],
    },
  });
  view.setBackgroundColor(options.colour);
  const { webContents: contents } = view;
  own = contents;
  maySend = options.maySend;
  isPassing = options.passing;
  let inLumen = false;
  /** Counts what was asked to show, so that only the last one does. */
  let turn = 0;
  contents.on('destroyed', () => {
    if (own !== contents) return;
    own = null;
    origin = null;
  });
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.setWindowOpenHandler(({ url }) => {
    if (inLumen && isOutsideLink(url)) options.openLink(url);
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-navigate', (event) => {
    if (!isEngineUrl(event.url)) event.preventDefault();
  });
  contents.on('will-frame-navigate', (event) => {
    if (!isEngineUrl(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!isEngineUrl(event.url)) event.preventDefault();
  });
  // Another project was chosen, for example. A page of the app itself comes
  // only when Lumen is gone, and then there is nothing to go back to.
  contents.on('will-prevent-unload', (event) => {
    if (!inLumen || options.leaves()) event.preventDefault();
  });
  contents.on('dom-ready', () => {
    if (inLumen)
      contents.insertCSS(`${LUMEN_STYLE}\n${LOOK_STYLE}`).catch(() => {});
  });
  contents.on('render-process-gone', () => {
    if (inLumen) options.lost();
  });
  contents.ipc.on('lumen:again', ({ senderFrame }) => {
    const isOwn = senderFrame !== null && senderFrame === contents.mainFrame;
    if (!inLumen && isOwn && senderFrame.url === message) options.again();
  });

  return {
    view,
    passing: options.passing,
    showMessage(url) {
      turn += 1;
      inLumen = false;
      origin = null;
      message = url;
      // The error would name the address, so nobody gets it.
      void contents.loadURL(url).catch(() => {});
    },
    async showLumen(engine) {
      const { origin: at, secret } = engine;
      turn += 1;
      const mine = turn;
      await takeLook(engine);
      // Lumen was closed in the meantime, or a page of the app says why not.
      if (mine !== turn || contents.isDestroyed()) return false;
      origin = at;
      inLumen = true;
      try {
        // Lumen's page takes the secret and clears it from its address.
        await contents.loadURL(`${at}/#token=${secret}`);
        // Going back would lead to the page of the app.
        contents.navigationHistory.clear();
        return true;
      } catch {
        return false;
      }
    },
    async ask(code) {
      if (!inLumen || contents.isDestroyed()) return null;
      let late: NodeJS.Timeout | undefined;
      const silence = new Promise<null>((resolve) => {
        late = setTimeout(resolve, PAGE_LIMIT_MS, null);
      });
      const said = contents.executeJavaScript(code).catch(() => null);
      const answer: unknown = await Promise.race([said, silence]);
      clearTimeout(late);
      return answer;
    },
    async close() {
      if (!contents.isDestroyed()) contents.close();
      // This session would otherwise keep it until the app quits.
      if (options.passing)
        await ownSession(PASSING_PARTITION).clearStorageData();
    },
  };
}
