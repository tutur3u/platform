import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  type BaseWindow,
  BrowserWindow,
  session,
  type WebContents,
} from 'electron';
import { giveFont } from '../bar-font.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { filterRequests } from '../offline/gate.ts';

/** What the person did in the window. */
export type TypedKey = { key: string } | 'remove';

/** The page of the window that is open now. */
let current: WebContents | null = null;

/**
 * Whether this is that very page. It lies over Settings, so the keys count
 * there, and only until it closes.
 */
export const isKeyPage = (page: WebContents): boolean => page === current;

const WIDTH = 440;
const HEIGHT = { least: 160, first: 232, most: 640 };
/** The window never stays longer than this over the app after a key was typed. */
const SAVING_MS = 30_000;

/**
 * A sheet of the app's own window where the person types a key. The key goes
 * from its field to this process, and no page of the app is part of it. With
 * `until` the sheet says that it is saving, and closes when that has ended.
 */
export function openKeySheet(
  parent: BaseWindow,
  sheet: {
    html: string;
    /** The colour behind the page, so that nothing flashes before it is drawn. */
    colour: string;
    isKey(value: unknown): value is string;
    mayRemove?: boolean;
  },
  /** The app locks, or the page has gone: the sheet goes and nothing was typed. */
  signal: AbortSignal,
  until?: Promise<unknown>
): Promise<TypedKey | null> {
  if (signal.aborted || parent.isDestroyed()) return Promise.resolve(null);
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(sheet.html)}`;
  // Kept in memory only, and shared with no other page.
  const partition = `key-${randomUUID()}`;
  const isolated = session.fromPartition(partition, { cache: false });
  filterRequests(isolated, (details, reply) =>
    reply({
      cancel:
        details.url !== url && !details.url.startsWith('data:font/ttf;base64,'),
    })
  );
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_page, _permission, reply) =>
    reply(false)
  );
  const window = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width: WIDTH,
    height: HEIGHT.first,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: sheet.colour,
    webPreferences: {
      partition,
      preload: fileURLToPath(
        new URL('../../preload/server-key.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
    },
  });
  const page = window.webContents;
  current = page;
  return new Promise((resolve) => {
    let isAnswered = false;
    let isClosed = false;
    const close = () => {
      if (isClosed) return;
      isClosed = true;
      isAnswered = true;
      if (current === page) current = null;
      stopLock();
      signal.removeEventListener('abort', close);
      parent.off('close', close);
      parent.off('closed', close);
      if (!window.isDestroyed()) window.destroy();
      // Closed in any other way than with an answer, nothing was typed.
      resolve(null);
    };
    // What waits for the end of the saving isn't under the signal any more.
    const stopLock = onLockNews(() => {
      if (isLocked()) close();
    });
    signal.addEventListener('abort', close, { once: true });
    parent.once('close', close);
    parent.once('closed', close);
    window.once('closed', close);
    page.once('render-process-gone', close);
    page.once('destroyed', close);
    page.once('preload-error', close);
    page.once('did-navigate-in-page', close);
    page.on('will-navigate', (event) => {
      event.preventDefault();
      close();
    });
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    const isMine = (event: Electron.IpcMainEvent) =>
      event.sender === page &&
      event.senderFrame === page.mainFrame &&
      page.mainFrame.url === url;
    page.ipc.on('key:size', (event, height: unknown) => {
      if (isClosed || !isMine(event) || typeof height !== 'number') return;
      if (!Number.isFinite(height)) return;
      const { least, most } = HEIGHT;
      const fits = Math.min(most, Math.max(least, Math.ceil(height)));
      window.setContentSize(WIDTH, fits);
    });
    page.once('did-finish-load', () => {
      if (isClosed || page.getURL() !== url) return close();
      page.once('did-start-navigation', close);
      page.ipc.once('key:done', (event, value: unknown) => {
        if (isAnswered) return;
        // Whatever isn't a key from this very page ends it.
        if (!isMine(event) || signal.aborted || parent.isDestroyed())
          return close();
        let typed: TypedKey;
        if (value === 'remove' && sheet.mayRemove) typed = value;
        else if (
          typeof value === 'object' &&
          value !== null &&
          'key' in value
        ) {
          if (!sheet.isKey(value.key)) return close();
          typed = { key: value.key };
        } else return close();
        isAnswered = true;
        resolve(typed);
        if (!until) return close();
        setTimeout(close, SAVING_MS).unref();
        void until.then(close, close);
      });
      const show = () => {
        if (!isClosed) window.show();
      };
      void giveFont(page).then(show, show);
    });
    page.loadURL(url).catch(close);
  });
}
