import { EventEmitter } from 'node:events';

/** Stands in for Electron, so the window code runs in a plain Node test. */
export const seen = {
  questions: 0,
  /** What the person answers: 1 leaves the page, 0 stays. */
  answer: 1,
  contents: [] as FakeContents[],
  windows: [] as BaseWindow[],
};

export class FakeContents extends EventEmitter {
  ipc = new EventEmitter();
  mainFrame = { framesInSubtree: [] };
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
    this.history.push(url);
    this.emit('did-navigate', {}, url);
  }
  /** The page has drawn, and answers that it is visible. */
  async draw(): Promise<void> {
    this.ipc.emit('page:drawn', {}, null);
    await new Promise((resolve) => setImmediate(resolve));
    this.ipc.emit('page:shown');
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
  send(channel: string): void {
    this.#mustExist();
    if (channel === 'page:answer' && !this.busy)
      setImmediate(() => this.ipc.emit('page:answering'));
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
  setWindowOpenHandler() {}
  session = {
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
  };
}

class FakeImage {
  isEmpty = () => false;
  getSize = () => ({ width: 1280 - 72, height: 860 });
}

export class ImageView {
  setImage() {}
  setBounds() {}
}

export class WebContentsView {
  readonly #contents: FakeContents;
  constructor(options: { webPreferences: Record<string, unknown> }) {
    this.#contents = new FakeContents(options.webPreferences);
  }
  /** As in Electron: gone once the page has closed. */
  get webContents(): FakeContents | undefined {
    return this.#contents.destroyed ? undefined : this.#contents;
  }
  setBackgroundColor() {}
  setBounds() {}
  setVisible(visible: boolean) {
    this.#contents.visible = visible;
  }
}

export class BaseWindow extends EventEmitter {
  static getAllWindows = () => seen.windows;
  destroyed = false;
  contentView = {
    pictures: 0,
    addChildView(view: object) {
      if (view instanceof ImageView) this.pictures += 1;
    },
    removeChildView(view: object) {
      if (view instanceof ImageView) this.pictures -= 1;
    },
  };
  constructor() {
    super();
    seen.windows.push(this);
  }
  getContentBounds = () => ({ width: 1280, height: 860 });
  isFocused = () => true;
  isDestroyed = () => this.destroyed;
  setTitle() {}
  setBackgroundColor() {}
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
  showMessageBoxSync() {
    seen.questions += 1;
    return seen.answer;
  },
  showMessageBox: async () => ({ response: 0 }),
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
export const nativeTheme = { shouldUseDarkColors: false };
export const shell = { openExternal: async () => {} };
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
};
export const app = Object.assign(new EventEmitter(), {
  quit() {},
  exit() {},
  isPackaged: false,
  userAgentFallback: '',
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
export const systemPreferences = { askForMediaAccess: async () => true };

const cookies = Object.assign(new EventEmitter(), {
  value: '',
  get: async () =>
    cookies.value ? [{ name: 'sb-test-auth-token', value: cookies.value }] : [],
});
export const session = {
  fromPartition: () => ({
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
  }),
};
export const autoUpdater = {};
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
