import { fileURLToPath } from 'node:url';
import {
  type BaseWindow,
  BrowserWindow,
  desktopCapturer,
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
import { type ShareChoice, shareChoice } from './rules.ts';

const SCREEN_SETTINGS =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const PICTURE = { width: 640, height: 400 };
/** The pause between two rounds of pictures. */
const PAUSE_MS = 2_000;
/** The other desktops are out of sight, so their pictures can be older. */
const ELSEWHERE_MS = 10_000;

async function takePictures(own: string): Promise<SharePicture[]> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: PICTURE,
    fetchWindowIcons: true,
  });
  const displays = new Map(
    screen.getAllDisplays().map((one) => [String(one.id), one.label])
  );
  return sources
    .filter((one) => one.id !== own && one.name && !one.thumbnail.isEmpty())
    .map((one) => ({
      id: one.id,
      kind: one.id.startsWith('screen:') ? 'screen' : 'window',
      name: displays.get(one.display_id) || one.name,
      icon: one.appIcon?.isEmpty() === false ? one.appIcon.toDataURL() : '',
      picture: `data:image/jpeg;base64,${one.thumbnail.toJPEG(75).toString('base64')}`,
    }));
}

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
  signal: AbortSignal
): Promise<ShareChoice | null> {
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
  const refresh = async () => {
    let pictures: SharePicture[] | null = null;
    try {
      // The first try also puts the app into the list of System Settings.
      pictures = await takePictures(window.getMediaSourceId());
    } catch (error) {
      console.info('[screen] No pictures to choose from:', String(error));
    }
    if (window.isDestroyed()) return;
    // Without the permission macOS gives empty pictures, and no names.
    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted')
      pictures = null;
    near = pictures;
    show();
    if (near) void lookElsewhere();
    if (!window.isVisible()) window.show();
    timer = setTimeout(() => void refresh(), PAUSE_MS);
  };
  return new Promise((resolve) => {
    let answer: ShareChoice | null = null;
    contents.ipc.on('share-panel:done', (event, value: unknown) => {
      if (event.senderFrame !== contents.mainFrame) return;
      answer = shareChoice(value, shown);
      if (answer && !offersSound) answer.sound = false;
      // Chosen, but gone in the meantime: the next pictures show it.
      if (value !== null && !answer) return;
      window.destroy();
    });
    contents.ipc.on('share-panel:settings', () =>
      openInSystemBrowser(SCREEN_SETTINGS)
    );
    const leave = () => {
      if (!window.isDestroyed()) window.destroy();
    };
    signal.addEventListener('abort', leave, { once: true });
    window.on('closed', () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', leave);
      resolve(answer);
    });
    contents.on('render-process-gone', leave);
    contents.once('dom-ready', () => {
      void giveFont(contents);
      contents.send('share-panel:text', text, offersSound, now);
      contents.send('share-panel:look', noticeLook());
      void refresh();
    });
    contents.loadURL(PANEL_PAGE).catch(leave);
  });
}
