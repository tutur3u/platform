import { fileURLToPath } from 'node:url';
import {
  type BaseWindow,
  BrowserWindow,
  screen,
  systemPreferences,
} from 'electron';
import type { SharePicture } from '../../shared/share-panel.ts';
import { giveFont } from '../bar-font.ts';
import { openInSystemBrowser } from '../computer.ts';
import type { Strings } from '../strings.ts';
import { noticeLook } from '../theme/theme.ts';
import { windowsElsewhere } from './elsewhere.ts';
import { PANEL_PAGE } from './panel-page.ts';
import { PICTURE, takePictures } from './pictures.ts';
import { type ShareChoice, shareChoice } from './rules.ts';

const SCREEN_SETTINGS =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
/** The pause between two rounds of pictures. */
const PAUSE_MS = 2_000;
/** The other desktops are out of sight, so their pictures can be older. */
const ELSEWHERE_MS = 10_000;
/** The panel says by then that macOS has not answered. */
const PICTURES_MS = 8_000;
/** A busy Mac can take many seconds to start the page. */
export const OPEN_MS = 20_000;

function placeInFront(window: BrowserWindow): void {
  const { workArea } = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint()
  );
  const { width, height } = window.getBounds();
  window.setBounds({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
  });
}

/**
 * A sheet of the app's own window with a picture of every screen and window.
 * Nothing is chosen until the person does it. Null: they changed their mind.
 * `failed`: there was no panel, or it broke, so they had no say.
 * Without a parent it is a window of its own over all apps, for a choice while
 * another app is in front.
 */
export function openSharePanel(
  parent: BaseWindow | null,
  text: Strings,
  offersSound: boolean,
  /** The switches that are on already. */
  now: { sound: boolean; motion: boolean },
  /** The app locks, so the panel goes and nothing was chosen. */
  signal: AbortSignal,
  /** Asked when the panel could show. False: it must not. */
  mayShow: () => Promise<boolean> = async () => true
): Promise<ShareChoice | null | 'failed'> {
  const window = new BrowserWindow({
    ...(parent
      ? { parent, modal: true }
      : { type: 'panel', title: text.shareChange }),
    show: false,
    width: 860,
    height: 560,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      // Kept in memory only, and shared with no other page.
      partition: 'share-panel',
      preload: fileURLToPath(
        new URL('../../preload/share-panel.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
    },
  });
  // The pictures of the screens are without the panel itself. macOS may not keep
  // to this, so a shared screen is hidden first: see `#change` in share.ts.
  window.setContentProtection(true);
  if (!parent) {
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    placeInFront(window);
  }
  const contents = window.webContents;
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  let shown = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let elsewhere: SharePicture[] = [];
  let askedAt = 0;
  let isAsking = false;
  let near: SharePicture[] | null = null;
  const show = () => {
    if (window.isDestroyed()) return;
    const ids = new Set(near?.map((one) => one.id));
    const pictures = near && [
      ...near,
      ...elsewhere.filter((one) => !ids.has(one.id)),
    ];
    shown = new Set(pictures?.map((one) => one.id));
    contents.send('share-panel:pictures', pictures);
  };
  const lookElsewhere = async () => {
    if (isAsking || Date.now() - askedAt < ELSEWHERE_MS) return;
    isAsking = true;
    elsewhere = await windowsElsewhere(PICTURE.width);
    askedAt = Date.now();
    isAsking = false;
    show();
  };
  const isRefused = () =>
    systemPreferences.getMediaAccessStatus('screen') !== 'granted';
  /** The last round that began, and the last one that was drawn. */
  let round = 0;
  let drawn = 0;
  const giveUp = () => {
    if (isRefused()) {
      near = null;
      show();
      // Nothing more is asked while macOS may still be asking the person.
      timer = setTimeout(giveUp, PAUSE_MS);
    } else if (near) void refresh();
    else contents.send('share-panel:late');
  };
  const refresh = async () => {
    round += 1;
    const mine = round;
    clearTimeout(timer);
    timer = setTimeout(giveUp, PICTURES_MS);
    let pictures: SharePicture[] | null = null;
    try {
      // The first try also puts the app into the list of System Settings.
      pictures = await takePictures(window.getMediaSourceId());
    } catch (error) {
      console.info('[screen] No pictures to choose from:', String(error));
    }
    // A late answer is still good, unless there is a newer one.
    if (window.isDestroyed() || mine < drawn) return;
    drawn = mine;
    // Without the permission macOS gives empty pictures, and no names.
    const refused = isRefused();
    near = refused ? null : (pictures ?? near);
    if (refused || near) show();
    else contents.send('share-panel:late');
    if (near) void lookElsewhere();
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), PAUSE_MS);
  };
  return new Promise((resolve) => {
    let answer: ShareChoice | null | 'failed' = null;
    contents.ipc.on('share-panel:done', (event, value: unknown) => {
      if (event.senderFrame !== contents.mainFrame) return;
      const choice = shareChoice(value, shown);
      if (choice && !offersSound) choice.sound = false;
      // Chosen, but gone in the meantime: the next pictures show it.
      if (value !== null && !choice) return;
      answer = choice;
      window.destroy();
    });
    contents.ipc.on('share-panel:again', () => void refresh());
    contents.ipc.on('share-panel:settings', () =>
      openInSystemBrowser(SCREEN_SETTINGS)
    );
    const leave = () => {
      if (!window.isDestroyed()) window.destroy();
    };
    const fail = () => {
      if (!window.isDestroyed()) answer = 'failed';
      leave();
    };
    const opening = setTimeout(fail, OPEN_MS);
    signal.addEventListener('abort', leave, { once: true });
    window.on('closed', () => {
      clearTimeout(opening);
      clearTimeout(timer);
      signal.removeEventListener('abort', leave);
      resolve(answer);
    });
    contents.on('render-process-gone', fail);
    contents.once('dom-ready', async () => {
      if (window.isDestroyed()) return;
      clearTimeout(opening);
      void giveFont(contents);
      contents.send('share-panel:text', text, offersSound, now);
      contents.send('share-panel:look', noticeLook());
      if (!(await mayShow())) return fail();
      if (window.isDestroyed()) return;
      // It waits for no picture: the person sees what it does, and can leave.
      window.show();
      void refresh();
    });
    contents.loadURL(PANEL_PAGE).catch(fail);
  });
}
