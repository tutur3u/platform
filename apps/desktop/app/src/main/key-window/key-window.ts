import { fileURLToPath } from 'node:url';
import { type BaseWindow, BrowserWindow, type WebContents } from 'electron';
import { isKey, type KeyQuestion, keyPage, mayRemove } from './key-page.ts';

/** What the person did in the window with the key. */
export type TypedKey = { key: string } | 'remove';

/** The page of the window that is open now. */
let current: WebContents | null = null;

/**
 * Whether this is that very page. It lies over Settings, so the keys count
 * there, and only until it closes.
 */
export const isKeyPage = (page: WebContents): boolean => page === current;

/**
 * A sheet of the app's own window where the person types a key. The key goes
 * from its field to this process, and no page of the app is part of it.
 */
export function askForKey(
  parent: BaseWindow,
  question: KeyQuestion,
  isSaved: boolean,
  language: 'en' | 'vi',
  /** The app locks, so the window goes and nothing was typed. */
  signal: AbortSignal
): Promise<TypedKey | null> {
  const window = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width: 460,
    // The sentence about background work takes more room.
    height: 'works' in question && question.works ? 440 : 400,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      // Kept in memory only, and shared with no other page.
      partition: 'server-key',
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
  const contents = window.webContents;
  current = contents;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  return new Promise((resolve) => {
    let answer: TypedKey | null = null;
    contents.ipc.on('server-key:done', (event, value: unknown) => {
      if (event.senderFrame !== contents.mainFrame) return;
      if (value === 'remove' && mayRemove(question)) answer = 'remove';
      else if (typeof value === 'object' && value !== null && 'key' in value) {
        if (!isKey(value.key)) return;
        answer = { key: value.key };
      }
      window.destroy();
    });
    const leave = () => {
      if (!window.isDestroyed()) window.destroy();
    };
    signal.addEventListener('abort', leave, { once: true });
    // Closed in any other way, nothing was typed.
    window.on('closed', () => {
      if (current === contents) current = null;
      signal.removeEventListener('abort', leave);
      resolve(answer);
    });
    window.once('ready-to-show', () => window.show());
    contents.on('render-process-gone', () => window.destroy());
    const page = encodeURIComponent(keyPage(question, isSaved, language));
    contents.loadURL(`data:text/html;charset=utf-8,${page}`).catch(leave);
  });
}
