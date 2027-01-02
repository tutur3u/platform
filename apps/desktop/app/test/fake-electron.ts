import { goesAway } from './gone-window.ts';
import { EventEmitter } from 'node:events';
import type { Keychain } from '../src/main/this-mac/keys.ts';

/** Stands in for Electron, so the window code runs in a plain Node test. */
export const seen = {
  questions: 0,
  /** The last one of them. */
  asked: '',
  /** What the person answers: 1 leaves the page, 0 stays. */
  answer: 1,
  contents: [] as FakeContents[],
  windows: [] as BaseWindow[],
  /** What the app asked or told in a box, and the button pressed there. */
  boxes: [] as {
    message: string;
    detail?: string;
    buttons?: string[];
    defaultId?: number;
    cancelId?: number;
  }[],
  button: 0,
  /** The file a person chooses, or null for "Cancel". */
  file: null as string | null,
  copied: '',
  folder: '',
  /** What macOS says to Touch ID or the password, for each time it asks. */
  proofs: [] as ((yes: boolean) => void)[],
  /** What each of them says, after "is trying to". */
  reasons: [] as string[],
  hasTouchId: true,
  screenAccess: 'granted',
  idle: 0,
  idleState: 'active',
  /** The system is asked for less motion. */
  lessMotion: false,
  /** The menu that is open over the window. */
  menu: null as FakeMenu | null,
};

class FakeIpc extends EventEmitter {
  handlers = new Map<string, (...args: unknown[]) => unknown>();
  handle(name: string, run: (...args: unknown[]) => unknown) {
    this.handlers.set(name, run);
  }
}

let made = 0;
export class FakeContents extends EventEmitter {
  readonly id = (made += 1);
  ipc = new FakeIpc();
  mainFrame = { framesInSubtree: [], url: '' };
  /** The channels of what the app told this page. */
  told: string[] = [];
  /** What the app sent last on each channel. */
  last = new Map<string, unknown[]>();
  unsaved = false;
  /** Too busy to answer anything. */
  busy = false;
  destroyed = false;
  focused = 0;
  visible = true;
  muted = false;
  /** Whether the page could be seen, for each time it was told to load. */
  seenAtLoad: boolean[] = [];
  url = '';
  history: string[] = [];
  readonly preferences: Record<string, unknown>;
  navigationHistory = {
    canGoBack: () => this.history.length > 1,
    canGoForward: () => false,
    goBack: () => this.#leave(() => this.arrive(this.history.at(-2) ?? '')),
    goForward() {},
  };
  constructor(preferences: Record<string, unknown>) {
    super();
    this.preferences = preferences;
    seen.contents.push(this);
  }
  /** Runs the page's own check, as Chromium does. True when it may leave. */
  mayLeave(): boolean {
    if (!this.unsaved) return true;
    let allowed = false;
    this.emit('will-prevent-unload', {
      preventDefault: () => {
        allowed = true;
      },
    });
    return allowed;
  }
  #leave(go: () => void): boolean {
    if (!this.mayLeave()) return false;
    this.unsaved = false;
    this.emit('did-start-navigation', { isMainFrame: true });
    go();
    return true;
  }
  arrive(url: string): void {
    this.url = url;
    this.mainFrame.url = url;
    this.history.push(url);
    this.emit('did-navigate', {}, url);
    this.emit('did-finish-load');
  }
  /** The page has drawn, and answers that it is visible. */
  async draw(colour: number[] | null = null): Promise<void> {
    this.ipc.emit('page:drawn', {}, colour);
    await new Promise((resolve) => setImmediate(resolve));
    this.ipc.emit('page:shown', {}, colour);
  }
  /** Someone clicks a link in this page. */
  click(url: string): void {
    this.emit('update-target-url', {}, url);
    if (!this.mayLeave()) return;
    let stopped = false;
    const preventDefault = () => {
      stopped = true;
    };
    this.emit('will-navigate', { url, preventDefault });
    if (!stopped) this.arrive(url);
  }
  setAudioMuted(muted: boolean): void {
    this.#mustExist();
    this.muted = muted;
  }
  async loadURL(url: string): Promise<void> {
    this.seenAtLoad.push(this.visible);
    await null;
    // As in Electron, when the page keeps its unsaved text.
    if (!this.#leave(() => this.arrive(url))) throw new Error('ERR_FAILED');
  }
  reload(): void {
    this.#leave(() => this.emit('did-navigate', {}, this.url));
  }
  #asked = false;
  close(options?: { waitForBeforeUnload: boolean }): void {
    if (this.destroyed) return;
    const { unsaved, busy } = this;
    if (options?.waitForBeforeUnload && unsaved && !busy && !this.#asked) {
      this.#asked = true;
      setImmediate(() => {
        this.#asked = false;
        if (this.mayLeave()) this.close();
      });
      return;
    }
    // As in Electron, also when the page is busy or is asked a second time.
    this.destroyed = true;
    this.emit('destroyed');
  }
  isDestroyed = () => this.destroyed;
  tools = false;
  isDevToolsOpened = () => this.tools;
  closeDevTools() {
    this.tools = false;
  }
  audible = false;
  isCurrentlyAudible = () => this.audible;
  isFocused = () => false;
  loading = false;
  isCrashed = () => false;
  isLoadingMainFrame = () => this.loading;
  getURL = () => this.url;
  /** Electron throws when a closed page is used. */
  #mustExist(): void {
    if (this.destroyed) throw new TypeError('Object has been destroyed');
  }
  getTitle(): string {
    this.#mustExist();
    return '';
  }
  send(channel: string, ...values: unknown[]): void {
    this.#mustExist();
    this.told.push(channel);
    this.last.set(channel, values);
    if (channel === 'page:answer' && !this.busy)
      setImmediate(() => this.ipc.emit('page:answering'));
    const asked = { senderFrame: this.mainFrame };
    if (channel === 'this-mac:draw')
      setImmediate(() => this.ipc.emit('this-mac:drawn', asked));
    // A test that needs a slow page takes `ipc` before it answers.
    if (channel === 'pages:draw' && !this.busy)
      setImmediate(() => this.ipc.emit('pages:drawn', asked, values[0]));
    if (channel === 'this-mac:health' && !this.busy)
      setImmediate(() => this.ipc.emit('this-mac:alive', asked, values[0]));
    if (channel === 'this-mac:save')
      setImmediate(() => this.ipc.emit('this-mac:saved', asked, !this.unsaved));
  }
  focus(): void {
    this.#mustExist();
    this.focused += 1;
  }
  capturePage = async () => new FakeImage({ width: 0, height: 0 });
  zoomLevel = 0;
  getZoomFactor = () => 1.2 ** this.zoomLevel;
  insertCSS = async (_css: string) => '';
  /** What a page says to code of the app. Without it, the page has no answer. */
  answers: (code: string) => unknown = () => null;
  executeJavaScriptInIsolatedWorld = async (
    _world: number,
    [script]: { code: string }[]
  ) => this.answers(script?.code ?? '');
  setWebRTCIPHandlingPolicy = (policy: string) => {
    this.webRtcPolicy = policy;
  };
  webRtcPolicy = '';
  throttled = true;
  setBackgroundThrottling(throttled: boolean) {
    this.throttled = throttled;
  }
  setWindowOpenHandler(decide: () => { action: string }) {
    this.newWindow = decide;
  }
  newWindow: () => { action: string } = () => ({ action: 'allow' });
  session = {
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
  };
}

class FakeImage {
  isEmpty = () => false;
  readonly getSize: () => { width: number; height: number };
  constructor({ width, height }: { width: number; height: number }) {
    this.getSize = () => ({ width, height });
  }
}

export class View {
  radius = 0;
  setBorderRadius(value: number) {
    this.radius = value;
  }
  setBackgroundColor(_colour: string) {}
  children: View[] = [];
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  shown = true;
  get pictures(): number {
    return this.children.filter((child) => child instanceof ImageView).length;
  }
  addChildView(view: View, at = this.children.length) {
    this.children = this.children.filter((child) => child !== view);
    this.children.splice(at, 0, view);
  }
  removeChildView(view: View) {
    this.children = this.children.filter((child) => child !== view);
  }
  setBounds(bounds: View['bounds']) {
    this.bounds = bounds;
  }
  getBounds = () => this.bounds;
  setVisible(visible: boolean) {
    this.shown = visible;
  }
}

export class ImageView extends View {
  setImage() {}
}

export class WebContentsView extends View {
  readonly #contents: FakeContents;
  constructor(options: { webPreferences: Record<string, unknown> }) {
    super();
    this.#contents = new FakeContents(options.webPreferences);
    this.#contents.capturePage = async () => new FakeImage(this.bounds);
  }
  /** As in Electron: gone once the page has closed. */
  get webContents(): FakeContents | undefined {
    return this.#contents.destroyed ? undefined : this.#contents;
  }
  override setBackgroundColor() {}
  override setVisible(visible: boolean) {
    super.setVisible(visible);
    this.#contents.visible = visible;
  }
}

export class BaseWindow extends EventEmitter {
  static getAllWindows = () => seen.windows;
  destroyed = false;
  static getFocusedWindow = () =>
    seen.windows.find(({ destroyed, focused }) => !destroyed && focused) ??
    null;
  focused = true;
  minimized = false;
  hidden = false;
  title = '';
  contentView = new View();
  /** What the app shows while it is not locked. */
  get stage(): View {
    return this.contentView.children[0] as View;
  }
  options: Record<string, unknown>;
  constructor(options: Record<string, unknown> = {}) {
    super();
    this.options = options;
    seen.windows.push(this);
  }
  getBounds = () => ({ x: 0, y: 0, width: 1280, height: 860 });
  getContentBounds = () => ({ width: 1280, height: 860 });
  isFocused = () => this.focused;
  isMinimized = () => this.minimized;
  full = false;
  isFullScreen = () => this.full;
  restore() {
    this.minimized = false;
  }
  show() {
    this.hidden = false;
    this.focused = true;
    this.emit('focus');
  }
  hide() {
    this.hidden = true;
  }
  isVisible = () => !this.isDestroyed();
  isDestroyed = () => this.destroyed;
  setTitle(title: string) {
    this.title = title;
  }
  colour = '';
  setBackgroundColor(colour: string) {
    this.colour = colour;
  }
  close(): void {
    let stopped = false;
    const preventDefault = () => {
      stopped = true;
    };
    this.emit('close', { preventDefault });
    if (!stopped) this.destroy();
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    goesAway(this);
    this.emit('closed');
  }
}

/** A window with one page of its own, such as a sheet. */
export class BrowserWindow extends BaseWindow {
  readonly webContents: FakeContents;
  isProtected = false;
  setContentProtection(isProtected: boolean) {
    this.isProtected = isProtected;
  }
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  isVisible = () => true;
  getMediaSourceId = () => 'window:999:0';
  bounds = { x: 1000, y: 300, width: 248, height: 480 };
  override getBounds = () => this.bounds;
  setBounds(bounds: BrowserWindow['bounds']) {
    this.bounds = bounds;
  }
  constructor(options: { webPreferences: Record<string, unknown> }) {
    super();
    this.hidden = 'show' in options && options.show === false;
    this.webContents = new FakeContents(options.webPreferences);
  }
  showInactive() {
    this.hidden = false;
  }
  async loadURL(url: string) {
    await this.webContents.loadURL(url);
    this.emit('ready-to-show');
  }
}

export { desktopCapturer } from './fake-capture.ts';

export const dialog = {
  showMessageBoxSync(_window: unknown, box: { message: string }) {
    seen.questions += 1;
    seen.asked = box.message;
    return seen.answer;
  },
  showMessageBox: async (_window: unknown, box: (typeof seen.boxes)[0]) => {
    seen.boxes.push(box);
    return { response: seen.button };
  },
  showSaveDialog: async () => ({ filePath: seen.file ?? '' }),
  showOpenDialog: async () => ({ filePaths: seen.file ? [seen.file] : [] }),
};
/** Runs the code at once, as if this were the page. */
export const contextBridge = {
  executeInMainWorld: (script: {
    func: (...args: unknown[]) => void;
    args?: unknown[];
  }) => script.func(...(script.args ?? [])),
  exposeInMainWorld() {},
};
export const ipcMain = new EventEmitter();
export const ipcRenderer = {
  /** What a page told the app, in order. */
  sent: [] as unknown[][],
  send(...given: unknown[]): void {
    ipcRenderer.sent.push(given);
  },
  sendSync: (_channel: string, ..._given: unknown[]): unknown => undefined,
  on() {},
};
export const webFrame = {
  css: [] as string[],
  insertCSS: (css: string) => webFrame.css.push(css),
};
export const nativeTheme = Object.assign(new EventEmitter(), {
  shouldUseDarkColors: false,
  themeSource: 'system',
});
export const clipboard = {
  writeText(text: string) {
    seen.copied = text;
  },
};
/** A test that needs the Keychain fills this in. */
export const safeStorage: Partial<Keychain> = {};
export const protocol = { registerSchemesAsPrivileged() {} };
export const shell = {
  openExternal: async () => {},
  showItemInFolder(path: string) {
    seen.folder = path;
  },
  async openPath(path: string) {
    seen.folder = `inside ${path}`;
    return '';
  },
};
/** What the start of the app has set up, in order. */
export const started = {
  name: '',
  userData: '',
  /** Answers one request of a web page. */
  request: null as
    | ((details: { url: string }, answer: (a: object) => void) => void)
    | null,
  /** Whether the check was there before the first page. */
  checkedFirst: false,
  scripts: [] as string[],
  switches: [] as string[],
  /** The arguments of a start that the app asked for itself. */
  again: null as string[] | null,
};
export const app = Object.assign(new EventEmitter(), {
  isActive: () => true,
  quit() {},
  exit() {},
  isPackaged: false,
  userAgentFallback: '',
  relaunch({ args }: { args: string[] }) {
    started.again = args;
  },
  commandLine: {
    hasSwitch: () => false,
    appendSwitch(name: string, value: string) {
      started.switches.push(`${name}=${value}`);
    },
  },
  setName(name: string) {
    started.name ||= name;
  },
  setPath(_name: string, path: string) {
    started.userData = path;
  },
  getPath: () => '/dev/null',
  getVersion: () => '0.1.7',
  getAppPath: () => '/dev/null/app.asar',
  getLocale: () => 'en',
  enableSandbox() {},
  requestSingleInstanceLock: () => true,
  setAsDefaultProtocolClient() {},
  isReady: () => true,
  whenReady: async () => {},
  /** Memory in use, in MB. The tests load nothing ahead unless they lower it. */
  used: 1e9,
  getAppMetrics: () => [{ memory: { workingSetSize: app.used * 1024 } }],
});
export const screen = {
  getPrimaryDisplay: () => ({
    id: 1,
    label: 'Built-in',
    workArea: { x: 0, y: 25, width: 1440, height: 875 },
  }),
  getDisplayMatching: () => screen.getPrimaryDisplay(),
  getDisplayNearestPoint: () => ({
    ...screen.getPrimaryDisplay(),
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
  }),
  getCursorScreenPoint: () => ({ x: 700, y: 500 }),
  getAllDisplays: () => [screen.getPrimaryDisplay()],
};
/** No update is there. */
/** Every note that was shown, with what it says. */
export const notes: { title: string; body: string }[] = [];
/** Those of them that the app has taken away again. */
export const closedNotes: typeof notes = [];
export class Notification {
  static isSupported = () => true;
  readonly text: { title: string; body: string };
  constructor(text: { title: string; body: string }) {
    this.text = text;
  }
  show() {
    notes.push(this.text);
  }
  close() {
    closedNotes.push(this.text);
  }
}

export const net = {
  fetch: async () => ({ ok: false }),
  isOnline: () => true,
};
export const powerMonitor = Object.assign(new EventEmitter(), {
  getSystemIdleTime: () => seen.idle,
  getSystemIdleState: () => seen.idleState,
});
export const webContents = {
  getAllWebContents: () => seen.contents.filter((page) => !page.destroyed),
};
/** The apps of this Mac that listen, and what one of them hears. */
export const notices = {
  sent: [] as [string, Record<string, unknown>][],
  heard: new Map<number, [string, (name: string, info: object) => void]>(),
  count: 0,
};
export const systemPreferences = {
  subscribeNotification(
    name: string,
    run: (name: string, info: object) => void
  ) {
    notices.count += 1;
    notices.heard.set(notices.count, [name, run]);
    return notices.count;
  },
  unsubscribeNotification: (id: number) => void notices.heard.delete(id),
  postNotification(name: string, info: Record<string, unknown>) {
    notices.sent.push([name, info]);
    for (const [wanted, run] of notices.heard.values())
      if (wanted === name) run(name, info);
  },
  getUserDefault: () => false,
  canPromptTouchID: () => seen.hasTouchId,
  promptTouchID: (reason: string) =>
    new Promise<void>((resolve, reject) => {
      seen.reasons.push(reason);
      seen.proofs.push((yes) => (yes ? resolve() : reject(new Error('No'))));
    }),
  askForMediaAccess: async () => true,
  getMediaAccessStatus: () => seen.screenAccess,
  getAnimationSettings: () => ({ prefersReducedMotion: seen.lessMotion }),
};

const cookies = Object.assign(new EventEmitter(), {
  value: '',
  get: async () =>
    cookies.value ? [{ name: 'sb-test-auth-token', value: cookies.value }] : [],
});
/** The session of the app's own screens. */
type Decide = (
  _who: null,
  _name: string,
  reply: (yes: boolean) => void
) => void;
const ownSession = (name: string) => {
  const made = Object.assign(new EventEmitter(), {
    name,
    protocol: {
      answer: null as ((request: { url: string }) => Promise<Response>) | null,
      isProtocolHandled: (): boolean => made.protocol.answer !== null,
      handle(
        _scheme: string,
        answer: (request: { url: string }) => Promise<Response>
      ) {
        made.protocol.answer = answer;
      },
    },
    webRequest: {
      ask: null as
        | ((details: object, reply: (answer: object) => void) => void)
        | null,
      onBeforeRequest(
        ask: (details: object, reply: (answer: object) => void) => void
      ) {
        made.webRequest.ask = ask;
      },
    },
    proxy: {} as object,
    async setProxy(proxy: object) {
      made.proxy = proxy;
    },
    /** What it says to anybody who asks for a permission. */
    allows: {
      check: (): boolean => true,
      device: (): boolean => true,
      request: ((_who, _name, reply) => reply(true)) as Decide,
    },
    setPermissionCheckHandler(decide: () => boolean) {
      made.allows.check = decide;
    },
    setPermissionRequestHandler(decide: Decide) {
      made.allows.request = decide;
    },
    setDevicePermissionHandler(decide: () => boolean) {
      made.allows.device = decide;
    },
    /** How often everything in it was deleted. */
    cleared: 0,
    async clearStorageData() {
      made.cleared += 1;
    },
  });
  return made;
};
export const own = ownSession('this-mac');
/** Settings has one of its own. */
export const ownOfSettings = ownSession('tuturuuu-settings');
/** And so has the search box. */
export const ownOfSearch = ownSession('tuturuuu-search');
export const session = {
  fromPartition: (name: string) =>
    [own, ownOfSettings, ownOfSearch].find((one) => one.name === name) ??
    website,
};
export const website = Object.assign(new EventEmitter(), {
  cookies,
  webRequest: {
    onBeforeRequest(request: typeof started.request) {
      started.request = request;
      started.checkedFirst = seen.contents.length === 0;
    },
  },
  registerPreloadScript: ({ filePath }: { filePath: string }) =>
    started.scripts.push(filePath),
  /** Every name leads into the local network here. */
  resolveHost: async () => ({ endpoints: [{ address: '192.168.1.1' }] }),
  setPermissionCheckHandler() {},
  setPermissionRequestHandler() {},
  setDevicePermissionHandler() {},
  setDisplayMediaRequestHandler() {},
});
export const autoUpdater = Object.assign(new EventEmitter(), {
  setFeedURL() {},
  checkForUpdates() {},
  quitAndInstall() {},
});
class FakeMenu {
  readonly items: Electron.MenuItemConstructorOptions[];
  #closed: () => void = () => {};
  constructor(items: Electron.MenuItemConstructorOptions[]) {
    this.items = items;
  }
  at = { x: 0, y: 0 };
  popup(options: { callback(): void; x: number; y: number }) {
    seen.menu = this;
    this.at = { x: options.x, y: options.y };
    this.#closed = options.callback;
  }
  closePopup() {
    if (seen.menu !== this) return;
    seen.menu = null;
    this.#closed();
  }
  /** Someone clicks this item, which also closes the menu. */
  choose(label: string) {
    const item = this.items.find((other) => other.label === label);
    this.closePopup();
    (item?.click as (() => void) | undefined)?.();
  }
}
/** A picture says what it was made from. */
export const nativeImage = {
  createFromBuffer: (bytes: Buffer) => ({
    ...{ bytes, isTemplate: false, isEmpty: () => true },
    setTemplateImage(is: boolean) {
      this.isTemplate = is;
    },
  }),
  createFromBitmap: (bytes: Buffer) => ({
    toDataURL: () => `data:image/png;base64,${bytes.toString('base64')}`,
  }),
};
export const Menu = {
  setApplicationMenu() {},
  buildFromTemplate: (items: Electron.MenuItemConstructorOptions[]) =>
    new FakeMenu(items),
};

/** Signs a person in, as the sign-in cookie would, or out. */
export async function signIn(person: string | null): Promise<void> {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { sub: person, session_id: person, aal: 'aal1' };
  cookies.value = !person
    ? ''
    : `base64-${part({ access_token: `${part({})}.${part(claims)}.x` })}`;
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await new Promise((resolve) => setTimeout(resolve, 130));
}
