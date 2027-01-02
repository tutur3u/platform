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

export type ShareToolbar = {
  draw(state: ToolbarState): void;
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
  let timer: NodeJS.Timeout | undefined;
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
  const look = () => {
    if (window.isDestroyed()) return;
    const at = screen.getCursorScreenPoint();
    const { bounds } = screen.getDisplayNearestPoint(at);
    const isShown = window.isVisible();
    const bar = isShown ? window.getBounds() : null;
    const now = Date.now();
    if (wantsToolbar(at, bounds, bar)) {
      stayUntil = Math.max(stayUntil, now + LEAVE_MS);
      if (!isShown) {
        place();
        window.showInactive();
      }
    } else if (isShown && now > stayUntil) window.hide();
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
    place();
    window.showInactive();
    stayUntil = Date.now() + FIRST_MS;
    timer = setInterval(look, LOOK_MS);
  });
  // The small window still has the button that stops.
  const close = () => {
    clearInterval(timer);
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
    close,
  };
}
