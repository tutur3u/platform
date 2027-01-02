import {
  BaseWindow,
  type BrowserWindow,
  type BrowserWindowConstructorOptions,
  screen,
  type WebContents,
  type WindowOpenHandlerResponse,
} from 'electron';
import { giveFont } from '../bar-font.ts';
import type { Strings } from '../strings.ts';
import { noticeLook } from '../theme/theme.ts';
import { windowHeight } from './rules.ts';
import { WINDOW_STYLE } from './window-style.ts';

const NAME = 'tuturuuu-share';
const WIDTH = 248;
const EDGE = 24;
/** A page that has not opened its window by then may not go on sharing. */
const OPEN_MS = 5_000;
/** A press counts for this long. */
const PRESS_MS = 1_000;

/** The lower right corner where the person has left it. */
let corner: { right: number; bottom: number } | null = null;

const expected = new WeakMap<WebContents, BrowserWindowConstructorOptions>();

/** Null: any other window, which is not opened at all. */
export function answerShareWindow(
  page: WebContents,
  url: string,
  frameName: string
): WindowOpenHandlerResponse | null {
  const options = expected.get(page);
  if (!options || frameName !== NAME || url !== 'about:blank') return null;
  // One for each share.
  expected.delete(page);
  return { action: 'allow', overrideBrowserWindowOptions: options };
}

const placeFor = (parent: BaseWindow | null) =>
  parent
    ? screen.getDisplayMatching(parent.getBounds())
    : screen.getPrimaryDisplay();

type Area = { x: number; y: number; width: number; height: number };

/** Where it was last, if that is on this screen. */
function placeIn(area: Area, height: number): { x: number; y: number } {
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const isHere =
    corner &&
    corner.right > area.x + WIDTH &&
    corner.right <= right &&
    corner.bottom > area.y + 100 &&
    corner.bottom <= bottom;
  const at =
    isHere && corner ? corner : { right: right - EDGE, bottom: bottom - EDGE };
  return { x: at.right - WIDTH, y: Math.max(area.y, at.bottom - height) };
}

/**
 * The small window over every other one, also of other apps, while a page
 * shares. The page opens it and draws into it, because only the page has the
 * videos of the others. The app decides that it is there: on top, left out of
 * captures, and once it closes the share ends with it.
 */
export class ShareWindow {
  readonly #page: WebContents;
  readonly #gone: () => void;
  readonly #timer: NodeJS.Timeout;
  #window: BrowserWindow | null = null;
  #isClosed = false;
  #pressedAt = 0;

  constructor(page: WebContents, text: Strings, gone: () => void) {
    this.#page = page;
    this.#gone = gone;
    const { workArea } = placeFor(BaseWindow.getFocusedWindow());
    const height = 480;
    expected.set(page, {
      type: 'panel',
      show: false,
      frame: false,
      transparent: true,
      width: WIDTH,
      height,
      ...placeIn(workArea, height),
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      acceptFirstMouse: true,
      title: text.shareNow,
      webPreferences: { devTools: false },
    });
    page.on('did-create-window', this.#onWindow);
    this.#timer = setTimeout(() => {
      if (!this.#window) this.#end();
    }, OPEN_MS);
  }

  readonly #onWindow = (window: BrowserWindow) => {
    clearTimeout(this.#timer);
    this.#window = window;
    window.on('closed', () => this.#end());
    window.setContentProtection(true);
    window.setAlwaysOnTop(true, 'screen-saver');
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    const contents = window.webContents;
    contents.on('will-navigate', (event) => event.preventDefault());
    // The page may ask to move or resize it, also out of sight.
    contents.on('content-bounds-updated', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('input-event', (_event, input) => {
      if (/^(?:mouseDown|mouseUp|rawKeyDown|keyDown|keyUp)$/.test(input.type))
        this.#pressedAt = Date.now();
    });
    const look = Object.entries(noticeLook().colours)
      .map(([name, value]) => `${name}: ${value};`)
      .join(' ');
    void giveFont(contents);
    contents
      .insertCSS(`:root { ${look} }\n${WINDOW_STYLE}`)
      .catch(() => {})
      .finally(() => {
        // Even without its style it has the button that stops.
        if (!window.isDestroyed()) window.showInactive();
      });
  };

  /** The person has just pressed something in it: a page can't make that up. */
  wasPressed(): boolean {
    return Date.now() - this.#pressedAt < PRESS_MS;
  }

  /** The lower edge stays, so the buttons there don't move away. */
  fit(value: unknown): void {
    const window = this.#window;
    if (!window || window.isDestroyed()) return;
    const bounds = window.getBounds();
    const { workArea } = screen.getDisplayMatching(bounds);
    const height = windowHeight(value, workArea.height);
    if (height === bounds.height) return;
    const y = Math.max(workArea.y, bounds.y + bounds.height - height);
    window.setBounds({ ...bounds, y, height });
  }

  #end(): void {
    if (this.#isClosed) return;
    this.close();
    this.#gone();
  }

  close(): void {
    this.#isClosed = true;
    clearTimeout(this.#timer);
    expected.delete(this.#page);
    if (!this.#page.isDestroyed())
      this.#page.removeListener('did-create-window', this.#onWindow);
    if (!this.#window || this.#window.isDestroyed()) return;
    const { x, y, width, height } = this.#window.getBounds();
    corner = { right: x + width, bottom: y + height };
    this.#window.destroy();
  }
}
