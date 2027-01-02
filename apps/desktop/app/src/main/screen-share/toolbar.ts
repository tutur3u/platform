import { fileURLToPath } from 'node:url';
import { BrowserWindow, screen } from 'electron';
import {
  SHARE_ACTS,
  type ShareAct,
  type ToolbarState,
} from '../../shared/share-panel.ts';
import { giveFont } from '../bar-font.ts';
import type { Strings } from '../strings.ts';
import { noticeLook } from '../theme/theme.ts';
import { wantsToolbar } from './rules.ts';
import { TOOLBAR_PAGE } from './toolbar-page.ts';

const HEIGHT = 76;
/** Room for the menu bar, which comes at the same edge in full screen. */
const MENU_BAR = 38;
const LOOK_MS = 150;
/** It shows itself once, so the person knows where it is. */
const FIRST_MS = 4_000;
/** The pointer may leave it for a moment. */
const LEAVE_MS = 600;
/** Long enough to read one sentence. */
const SAY_MS = 6_000;

export type ShareToolbar = {
  draw(state: ToolbarState): void;
  /** Comes with a few words beside its buttons for a while. Empty: no more. */
  say(words: string, ms?: number): void;
  close(): void;
};

/**
 * What the person can change while sharing. It comes when the pointer is at
 * the upper edge of a screen, over every app, and asks macOS to leave it out of
 * captures. The page has no part in it, so it can always stop the share.
 */
export function openShareToolbar(
  text: Strings,
  state: ToolbarState,
  press: (act: ShareAct) => void
): ShareToolbar {
  const window = new BrowserWindow({
    type: 'panel',
    show: false,
    frame: false,
    transparent: true,
    width: 520,
    height: HEIGHT,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    title: text.shareNow,
    webPreferences: {
      // Never written to disk.
      partition: 'share-toolbar',
      preload: fileURLToPath(
        new URL('../../preload/share-toolbar.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      devTools: false,
    },
  });
  window.setContentProtection(true);
  window.setAlwaysOnTop(true, 'screen-saver');
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  const contents = window.webContents;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  let last = state;
  let isReady = false;
  let stayUntil = 0;
  // `isVisible` also says no for a window that macOS has on the screen.
  let isShown = false;
  let timer: NodeJS.Timeout | undefined;
  let saying: NodeJS.Timeout | undefined;
  const place = (width = window.getBounds().width) => {
    const { bounds, workArea } = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint()
    );
    window.setBounds({
      width,
      height: HEIGHT,
      x: Math.round(bounds.x + (bounds.width - width) / 2),
      y: bounds.y + Math.max(workArea.y - bounds.y, MENU_BAR) + 4,
    });
  };
  const come = (ms: number) => {
    stayUntil = Math.max(stayUntil, Date.now() + ms);
    if (isShown) return;
    isShown = true;
    place();
    window.showInactive();
  };
  const look = () => {
    if (window.isDestroyed()) return;
    const at = screen.getCursorScreenPoint();
    const { bounds } = screen.getDisplayNearestPoint(at);
    const bar = isShown ? window.getBounds() : null;
    if (wantsToolbar(at, bounds, bar)) come(LEAVE_MS);
    else if (isShown && Date.now() > stayUntil) {
      isShown = false;
      window.hide();
    }
  };
  contents.ipc.on('share-toolbar:press', (_event, act: unknown) => {
    const known = SHARE_ACTS.find((one) => one === act);
    if (known) press(known);
  });
  contents.ipc.on('share-toolbar:width', (_event, value: unknown) => {
    const width = Math.min(Math.max(Math.ceil(Number(value) || 0), 120), 900);
    place(width);
  });
  contents.once('dom-ready', () => {
    void giveFont(contents);
    contents.send('share-toolbar:look', noticeLook());
    contents.send('share-toolbar:text', text);
    contents.send('share-toolbar:draw', last);
    isReady = true;
    come(FIRST_MS);
    timer = setInterval(look, LOOK_MS);
  });
  // The small window still has the button that stops.
  const close = () => {
    clearInterval(timer);
    clearTimeout(saying);
    if (!window.isDestroyed()) window.destroy();
  };
  window.on('closed', close);
  contents.on('render-process-gone', close);
  contents.loadURL(TOOLBAR_PAGE).catch(close);
  return {
    draw(next) {
      last = next;
      if (isReady && !contents.isDestroyed())
        contents.send('share-toolbar:draw', next);
    },
    say(words, ms = SAY_MS) {
      if (!isReady || contents.isDestroyed()) return;
      clearTimeout(saying);
      contents.send('share-toolbar:say', words);
      if (!words) return;
      come(ms);
      saying = setTimeout(() => {
        if (!contents.isDestroyed()) contents.send('share-toolbar:say', '');
      }, ms);
    },
    close,
  };
}
