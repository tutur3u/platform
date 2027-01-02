import { randomUUID } from 'node:crypto';
import { type Rectangle, type View, WebContentsView } from 'electron';
import { isLocked, onLockNews } from '../lock/state.ts';
import { filterRequests } from '../offline/gate.ts';
import { loginLook } from '../theme/theme.ts';
import { checkAddress } from './check-there.ts';

/** The card in the page of the form, in its pixels: where its title ends, too. */
export type Card = Rectangle & { top: number; rem: number };
export type Place = { card(): Card; onMoved(run: () => void): () => void };

/** What the check needs to be whole. */
const LEAST_WIDTH = 300;

/** A fresh, nonpersistent view with no preload, app cookies or app IPC. */
export async function checkHuman(
  parent: View,
  place: Place,
  language: 'en' | 'vi',
  signal: AbortSignal
): Promise<string | null | false> {
  if (signal.aborted || isLocked()) return null;
  const address = checkAddress(language);
  const view = new WebContentsView({
    webPreferences: {
      partition: `login-check-${randomUUID()}`,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: false,
      spellcheck: false,
      webviewTag: false,
    },
  });
  const contents = view.webContents;
  const isolated = contents.session;
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_page, _permission, answer) =>
    answer(false)
  );
  isolated.on('will-download', (event) => event.preventDefault());
  // Not `webRequest` itself: that would take the gate of Offline mode away.
  filterRequests(isolated, (request, answer) => {
    const allow =
      request.resourceType === 'mainFrame'
        ? request.url === address
        : /^(?:blob:)?https:\/\/challenges\.cloudflare\.com\//.test(
            request.url
          );
    answer({ cancel: !allow });
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const stop = new AbortController();
  const cancel = () => stop.abort();
  const off = onLockNews(() => {
    if (isLocked()) cancel();
  });
  const deadline = setTimeout(cancel, 95000);
  signal.addEventListener('abort', cancel, { once: true });
  contents.on('will-navigate', (event) => {
    event.preventDefault();
    cancel();
  });
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame) {
      event.preventDefault();
      cancel();
    }
  });
  contents.on('did-navigate-in-page', (_event, _url, main) => {
    if (main) cancel();
  });
  contents.once('render-process-gone', cancel);
  contents.once('destroyed', cancel);
  let stopMoving = () => {};
  let dismissed = false;
  contents.on('before-input-event', (_event, input) => {
    if (input.key === 'Escape') {
      dismissed = true;
      cancel();
    }
  });
  const { '--card': ground = '', '--card-foreground': ink = '' } =
    loginLook().tokens;
  view.setBackgroundColor(ground);
  // Until its page is there, the words of the form say what is going on.
  view.setVisible(false);
  contents.once('dom-ready', () => {
    void contents
      .insertCSS(`html, body { background: ${ground}; color: ${ink}; }`)
      .catch(() => {})
      .then(() => {
        if (!stop.signal.aborted) view.setVisible(true);
      });
  });
  /** Inside the card, under its title. The way out below it stays free. */
  const size = () => {
    const { x, y, width: all, height: high, top, rem } = place.card();
    const width = Math.max(LEAST_WIDTH, all - 2);
    view.setBounds({
      x: Math.round(x + (all - width) / 2),
      y: Math.round(top),
      width: Math.round(width),
      height: Math.round(Math.max(0, Math.min(19 * rem, y + high - top - 1))),
    });
  };
  const ended = new Promise<null>((resolve) =>
    stop.signal.addEventListener('abort', () => resolve(null), { once: true })
  );
  try {
    parent.addChildView(view);
    size();
    stopMoving = place.onMoved(size);
    const run = async () => {
      await contents.loadURL(address);
      if (stop.signal.aborted || contents.getURL() !== address) return null;
      contents.focus();
      const result: unknown = await contents.executeJavaScript(
        'window.desktopResult'
      );
      if (
        stop.signal.aborted ||
        signal.aborted ||
        isLocked() ||
        contents.getURL() !== address
      )
        return null;
      return typeof result === 'string' &&
        result.length > 0 &&
        result.length <= 2048
        ? result
        : null;
    };
    const result = await Promise.race([ended, run()]);
    return dismissed ? false : result;
  } catch {
    return dismissed ? false : null;
  } finally {
    cancel();
    clearTimeout(deadline);
    off();
    signal.removeEventListener('abort', cancel);
    stopMoving();
    parent.removeChildView(view);
    if (!contents.isDestroyed()) contents.close();
  }
}
