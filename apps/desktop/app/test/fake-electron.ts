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
  boxes: [] as { message: string; detail?: string }[],
  button: 0,
  /** How often a button of the app asked for a restart. */
  restarts: 0,
  /** The file a person chooses, or null for "Cancel". */
  file: null as string | null,
  copied: '',
  folder: '',
  /** The system is asked for less motion. */
  lessMotion: false,
};

class FakeIpc extends EventEmitter {
  handlers = new Map<string, (...args: unknown[]) => unknown>();
  handle(name: string, run: (...args: unknown[]) => unknown) {
    this.handlers.set(name, run);
  }
}

export class FakeContents extends EventEmitter {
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
  #leave(go: () => void): void {
    if (!this.mayLeave()) return;
    this.unsaved = false;
    this.emit('did-start-navigation', { isMainFrame: true });
    go();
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
    this.#leave(() => this.arrive(url));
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
  isFocused = () => false;
  isLoadingMainFrame = () => false;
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
    if (channel === 'this-mac:save')
      setImmediate(() => this.ipc.emit('this-mac:saved', asked, !this.unsaved));
  }
  focus(): void {
    this.#mustExist();
    this.focused += 1;
  }
  capturePage = async () => new FakeImage();
  setWebRTCIPHandlingPolicy = (policy: string) => {
    this.webRtcPolicy = policy;
  };
  webRtcPolicy = '';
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
  getSize = () => ({ width: 1280 - 72, height: 860 });
}

export class View {
  children: View[] = [];
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  shown = true;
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
  }
  /** As in Electron: gone once the page has closed. */
  get webContents(): FakeContents | undefined {
    return this.#contents.destroyed ? undefined : this.#contents;
  }
  setBackgroundColor() {}
  override setVisible(visible: boolean) {
    super.setVisible(visible);
    this.#contents.visible = visible;
  }
}

export class BaseWindow extends EventEmitter {
  static getAllWindows = () => seen.windows;
  destroyed = false;
  contentView = new (class extends View {
    get pictures(): number {
      return this.children.filter((child) => child instanceof ImageView).length;
    }
  })();
  constructor() {
    super();
    seen.windows.push(this);
  }
  getContentBounds = () => ({ width: 1280, height: 860 });
  isFocused = () => true;
  isMinimized = () => false;
  restore() {}
  show() {}
  isDestroyed = () => this.destroyed;
  setTitle() {}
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
    this.emit('closed');
  }
}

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
  sendSync: (_channel: string, ..._given: unknown[]): unknown => undefined,
  on() {},
};
export const nativeTheme = Object.assign(new EventEmitter(), {
  shouldUseDarkColors: false,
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
/** Only the packed app makes a copy in a process of its own. */
export const utilityProcess = {
  fork() {
    throw new Error('No test starts one');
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
  /** What the window "About" says. */
  about: {} as object,
  /** The arguments of a start that the app asked for itself. */
  again: null as string[] | null,
};
export const app = Object.assign(new EventEmitter(), {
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
  setAboutPanelOptions(about: object) {
    started.about = about;
  },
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
/** No update is there. */
export const net = { fetch: async () => ({ ok: false }) };
export const systemPreferences = {
  askForMediaAccess: async () => true,
  getAnimationSettings: () => ({ prefersReducedMotion: seen.lessMotion }),
};

const cookies = Object.assign(new EventEmitter(), {
  value: '',
  get: async () =>
    cookies.value ? [{ name: 'sb-test-auth-token', value: cookies.value }] : [],
});
/** The session of the app's own screens. */
export const own = Object.assign(new EventEmitter(), {
  name: 'this-mac',
  protocol: {
    answer: null as ((request: { url: string }) => Promise<Response>) | null,
    isProtocolHandled: (): boolean => own.protocol.answer !== null,
    handle(
      _scheme: string,
      answer: (request: { url: string }) => Promise<Response>
    ) {
      own.protocol.answer = answer;
    },
  },
  webRequest: {
    ask: null as
      | ((details: object, reply: (answer: object) => void) => void)
      | null,
    onBeforeRequest(
      ask: (details: object, reply: (answer: object) => void) => void
    ) {
      own.webRequest.ask = ask;
    },
  },
  proxy: {} as object,
  async setProxy(proxy: object) {
    own.proxy = proxy;
  },
  /** What it says to anybody who asks for a permission. */
  allows: {
    check: (): boolean => true,
    device: (): boolean => true,
    request: (_who: null, _name: string, reply: (yes: boolean) => void) =>
      reply(true),
  },
  setPermissionCheckHandler(decide: () => boolean) {
    own.allows.check = decide;
  },
  setPermissionRequestHandler(decide: (typeof own.allows)['request']) {
    own.allows.request = decide;
  },
  setDevicePermissionHandler(decide: () => boolean) {
    own.allows.device = decide;
  },
});
export const session = {
  fromPartition: (name: string) => (name === own.name ? own : website),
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
});
export const autoUpdater = Object.assign(new EventEmitter(), {
  setFeedURL() {},
  checkForUpdates() {},
  quitAndInstall() {},
});
export const Menu = { setApplicationMenu() {}, buildFromTemplate: () => ({}) };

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
