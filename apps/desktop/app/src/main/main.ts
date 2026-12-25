import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  app,
  autoUpdater,
  dialog,
  Menu,
  net,
  safeStorage,
  session,
  shell,
} from 'electron';
import { AppUse } from './app-use.ts';
import type { AppWindow } from './app-window.ts';
import {
  browserName,
  dataName,
  DOWNLOAD_URL,
  PRODUCT_NAME,
  PROTOCOL_SCHEME,
  SESSION_PARTITION,
  UPDATE_FEED_URL,
  UPDATE_INTERVAL_MS,
} from './config.ts';
import { protocolUrlFromArgv, resolveOpenLink } from './deep-link.ts';
import { clearDownloads, saveDownload } from './downloads.ts';
import { keepOffLocalNetwork, neverListenForDevices } from './local-network.ts';
import { createLumen, type Lumen, type Question } from './lumen/lumen.ts';
import { aboutText, menuTemplate } from './menu.ts';
import { PendingLogin } from './oauth.ts';
import { createRestart } from './restart.ts';
import { hardenSession } from './session.ts';
import { languageOf, type Strings, stringsFor } from './strings.ts';
import { copyApart } from './takeover/apart.ts';
import { Takeover } from './takeover/takeover.ts';
import { FirstStart } from './this-mac/first-start.ts';
import { refusal } from './this-mac/gate.ts';
import { messageText } from './this-mac/message-text.ts';
import { Notes } from './this-mac/notes.ts';
import { Places } from './this-mac/places.ts';
import { ThisMac } from './this-mac/this-mac.ts';
import { registerOwnScheme } from './this-mac/view.ts';
import { TriedUpdates } from './tried-updates.ts';
import { unmarkUpdate } from './unpacked-update.ts';
import { createUpdateNotice } from './update-notice.ts';
import { createUpdater } from './updater.ts';
import { decideNavigation } from './url-policy.ts';
import { createAppWindow } from './window.ts';

const pendingLogin = new PendingLogin();
let appWindow: AppWindow | null = null;
/** The planner stays open while the app runs, with a window or without. */
let planner: { thisMac: ThisMac; notes: Notes } | null = null;
/** Undefined until the first window. It outlives a window, never the app. */
let lumen: Lumen | null | undefined;
/** Null where this app must not look for a separate Lumen. */
let takeover: Takeover | null = null;
/** Nobody has chosen how to start. It stays so while no window is open. */
let isChoosing = false;
/** The app is on its way out, unless the person keeps the window. */
let isEnding = false;
let showMenu = () => {};
/** The person kept the window, so nothing restarts either. */
let stayed = () => {};
let restartApp = () => {};
/** A link that launched the app, held until the window can open it. */
let launchUrl: string | null = null;

/** One for all windows, so that a choice made without one counts too. */
let began: FirstStart | null = null;
const firstStart = (): FirstStart =>
  (began ??= new FirstStart(
    join(app.getPath('userData'), 'started'),
    // The planner is only for the Mac so far.
    process.platform === 'darwin',
    lumenFolder()
  ));

function showWindow(initialUrl?: string): void {
  if (appWindow) {
    if (initialUrl) appWindow.open(initialUrl);
    if (appWindow.window.isMinimized()) appWindow.window.restore();
    appWindow.window.show();
    return;
  }
  // Lumen may take a few seconds to close. A new window would not last.
  if (isEnding) return;
  planner ??= openPlanner();
  if (lumen === undefined) lumen = prepareLumen();
  appWindow = createAppWindow({
    ...planner,
    lumen,
    locale: app.getLocale(),
    text: stringsFor(app.getLocale()),
    pendingLogin,
    choosing(is) {
      isChoosing = is;
      showMenu();
    },
    stayed() {
      isEnding = false;
      stayed();
    },
    restart: () => restartApp(),
    firstStart: firstStart(),
    use: new AppUse(join(app.getPath('userData'), 'app-use.json')),
    ...(initialUrl && { initialUrl }),
  });
  appWindow.window.on('closed', () => {
    appWindow = null;
    void lumen?.close();
  });
}

/** Longer than Lumen may take, so a fault in it can't keep the app open. */
const LUMEN_LIMIT_MS = 7_000;
/** The installer only has to note that the app opens again. */
const INSTALL_LIMIT_MS = 5_000;

/** The first button goes back, also with Return and Escape. */
const STAY = { type: 'question', defaultId: 0, cancelId: 0 } as const;

/** This app's own, never that of a separate Lumen. */
const lumenFolder = () => join(app.getPath('userData'), 'Lumen');
/** Where the separate Lumen app keeps its data. It is never opened here. */
const LUMEN_APART = 'Library/Application Support/Lumen/data/lumen.db';

/** Without a window nobody can answer, so the first button counts. */
async function ask(question: Question, signal?: AbortSignal): Promise<number> {
  if (!appWindow) return 0;
  const box = { ...STAY, ...question, ...(signal && { signal }) };
  return (await dialog.showMessageBox(appWindow.window, box)).response;
}

/** Why this app may keep no data now. Null only after a clear yes. */
const refused = async () =>
  app.isPackaged
    ? refusal({
        isPackaged: app.isPackaged,
        execPath: process.execPath,
        pid: process.pid,
        platform: process.platform,
        env: process.env,
      })
    : null;

/** False: the person wants to stay in Lumen. */
async function closeLumen(made: Lumen): Promise<boolean> {
  if (made.state === 'open' && !(await made.mayClose())) return false;
  await made.close();
  return true;
}

let isBringing = false;
/**
 * Brings the data of the separate Lumen here: after a click there, at the start
 * of this app, or from the menu. After a click, Lumen's page asks when it opens.
 */
async function bringLumen(from: 'click' | 'start' | 'menu'): Promise<void> {
  if (isBringing || !lumen || !takeover || lumen.state === 'starting') return;
  const { isExpected } = takeover;
  if (!isExpected && from === 'click') return;
  isBringing = true;
  try {
    const wasOpen = lumen.state === 'open';
    // Lumen's own page says what is wrong, but only to somebody who asked.
    if (!isExpected && (await refused()) !== null) {
      if (from === 'menu') appWindow?.openApp('lumen');
      return;
    }
    if (!(await closeLumen(lumen))) return;
    const isWanted = isExpected || (await takeover.offer(from === 'menu'));
    if (isWanted) {
      // Lumen may have been opened while the question was there.
      if (!(await closeLumen(lumen))) return;
      // They have chosen how to start, so the first page has nothing to ask.
      firstStart().done();
    } else if (!wasOpen) return;
    showWindow();
    appWindow?.openApp('lumen');
  } catch {
    console.warn('[takeover] The question about Lumen could not be asked');
  } finally {
    isBringing = false;
  }
}

/** Whether this app has Lumen. Nothing starts before somebody opens it. */
function prepareLumen(): Lumen | null {
  const { isPackaged } = app;
  // Beside the archive, or in the folder the packager takes it from.
  const folder = isPackaged
    ? join(dirname(app.getAppPath()), 'lumen')
    : join(app.getAppPath(), 'engine');
  const program = process.platform === 'win32' ? 'lumen.exe' : 'lumen';
  const engine = join(folder, program);
  if (!existsSync(engine)) return null;
  // People ask for it, in the released app and on a Mac. A run with a folder of
  // its own is a test, and never looks at the data of the person.
  if (
    isPackaged &&
    process.platform === 'darwin' &&
    !app.commandLine.hasSwitch('user-data-dir')
  )
    takeover = new Takeover({
      home: app.getPath('home'),
      folder: lumenFolder(),
      later: join(app.getPath('userData'), 'lumen-later'),
      language: languageOf(app.getLocale()),
      ask,
      copy: copyApart,
    });
  const made = createLumen({
    takeover,
    folder: lumenFolder(),
    engine,
    language: languageOf(app.getLocale()),
    keychain: isPackaged,
    refused,
    hasDataApart: () =>
      process.platform === 'darwin' && existsSync(join(homedir(), LUMEN_APART)),
    ask,
    askNow: (question) =>
      appWindow
        ? dialog.showMessageBoxSync(appWindow.window, { ...STAY, ...question })
        : 0,
    openLink(url) {
      const decision = decideNavigation(url);
      // Our own pages too: Lumen's links leave the app.
      if (decision.action === 'external' || decision.action === 'allow')
        shell.openExternal(decision.url).catch(() => {
          console.warn('[lumen] The system browser could not open a link');
        });
    },
    changed: () => appWindow?.lumenChanged(),
  });
  let gone = false;
  app.on('will-quit', (event) => {
    if (gone) return;
    event.preventDefault();
    const late = new Promise((resolve) => setTimeout(resolve, LUMEN_LIMIT_MS));
    void Promise.race([made.close(), late])
      .catch(() => {})
      .then(() => {
        gone = true;
        // With Lumen closed already, Electron is still calling the first quit
        // off here, and would ignore this one.
        setImmediate(() => app.quit());
      });
  });
  return made;
}

/** Opens nothing yet. It looks at the disk when somebody asks for it. */
function openPlanner(): { thisMac: ThisMac; notes: Notes } {
  const { names } = messageText(languageOf(app.getLocale()));
  const thisMac = new ThisMac({
    places: new Places(join(app.getPath('userData'), 'This Mac')),
    keychain: safeStorage,
    now: () => new Date(),
    names,
    refused: () =>
      refusal({
        isPackaged: app.isPackaged,
        execPath: process.execPath,
        pid: process.pid,
        platform: process.platform,
        env: process.env,
      }),
    copyFailed() {
      console.warn('[this-mac] The copy of today could not be made');
      notes.copyFailed();
    },
  });
  const notes = new Notes(thisMac, Date.now);
  // Closing it properly folds the log into the database.
  app.on('will-quit', () => thisMac.close());
  return { thisMac, notes };
}

function handleProtocolUrl(raw: string): void {
  if (!app.isReady()) {
    launchUrl = raw;
    return;
  }
  const target = resolveOpenLink(raw) ?? pendingLogin.resolve(raw);
  if (!target) console.warn('[protocol] Ignored an unsupported link');
  showWindow(target ?? undefined);
}

function start(): void {
  // Electron has named the keychain entry by now.
  app.setName(PRODUCT_NAME);
  const text = stringsFor(app.getLocale());
  const webSession = session.fromPartition(SESSION_PARTITION);
  keepOffLocalNetwork(webSession);
  hardenSession(webSession, text, {
    isWanted: (contents) => appWindow?.isWanted(contents) ?? false,
    inFront: async (contents) => (await appWindow?.inFront(contents)) ?? false,
  });
  clearDownloads();
  webSession.on('will-download', saveDownload);

  const { thisMac, notes } = (planner ??= openPlanner());
  if (lumen === undefined) lumen = prepareLumen();
  // "About" in the menu. macOS adds the icon and, in brackets, the build.
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    credits: aboutText(text, PRODUCT_NAME, lumen !== null),
  });
  const restart = createRestart({
    ask: () => askToRestart(text),
    quit: () => app.quit(),
    install() {
      updater.install();
      // Without its file the installer can't open the app again. It must not
      // stay open without a window for that.
      setTimeout(() => app.quit(), INSTALL_LIMIT_MS).unref();
    },
    // With nothing but its own path.
    reopen: () => app.relaunch({ args: [] }),
  });
  ({ stayed, restart: restartApp } = restart);
  // After Lumen and the planner, which close at the same event.
  app.on('will-quit', restart.quits);
  app.on('did-become-active', () => void restart.inFront());
  showMenu = () =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        menuTemplate(text, messageText(languageOf(app.getLocale())), {
          open(app) {
            showWindow();
            appWindow?.openApp(app);
          },
          withDesk(run) {
            showWindow();
            if (appWindow) void run(appWindow.desk());
          },
          reminds: {
            get: () => notes.reminds,
            set: (on) => {
              notes.reminds = on;
            },
          },
          hasLumen: lumen !== null,
          fromLumen: takeover && (() => void bringLumen('menu')),
          isChoosing,
          restart: restart.isReady() ? restart.restart : null,
          back: () => appWindow?.back(),
          forward: () => appWindow?.forward(),
          reload: () => appWindow?.reload(),
        })
      )
    );
  notes.onReminds = showMenu;
  showMenu();
  // Only the planner knows whether the reminder is on.
  void thisMac.situation().then(showMenu);

  if (launchUrl) handleProtocolUrl(launchUrl);
  else showWindow();
  void bringLumen('start');

  const notice = createUpdateNotice({
    version: app.getVersion(),
    async load() {
      const answer = await net.fetch(UPDATE_FEED_URL ?? '', {
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.timeout(30_000),
      });
      return answer.ok ? answer.text() : '';
    },
    tried: new TriedUpdates(join(app.getPath('userData'), 'updates')),
    tell: () => !restart.isReady() && offerDownload(text),
  });
  const updater = createUpdater({
    feedUrl: UPDATE_FEED_URL,
    isPackaged: app.isPackaged,
    platform: process.platform,
    loadBackend: () => autoUpdater,
    unpacked: () => unmarkUpdate(app.getPath('home')),
    failed: () => notice.failed(),
    ready() {
      notice.downloaded();
      restart.ready();
      showMenu();
    },
  });
  const look = async () => {
    if (updater.status !== 'enabled' && updater.status !== 'unavailable')
      return;
    if (await notice.check()) updater.check();
  };
  void look();
  setInterval(() => void look(), UPDATE_INTERVAL_MS);
}

/**
 * The window for a question about an update. Null if there is none, or while
 * a call is running or the app is ending: the question would be in the way.
 */
const windowForUpdate = () =>
  appWindow && !isEnding && !appWindow.isInCall() ? appWindow.window : null;

/** Null if nobody can be asked now. */
function askToRestart(text: Strings): Promise<boolean> | null {
  const window = windowForUpdate();
  if (!window || window.isMinimized()) return null;
  return dialog
    .showMessageBox(window, {
      type: 'info',
      message: text.restartTitle,
      detail: text.restartBody,
      buttons: [text.restartNow, text.later],
      // Somebody may be typing when this comes up.
      defaultId: 1,
      cancelId: 1,
    })
    .then(({ response }) => response === 0);
}

/** False if it can't be shown now. */
function offerDownload(text: Strings): boolean {
  const window = windowForUpdate();
  if (!window) return false;
  void dialog
    .showMessageBox(window, {
      type: 'info',
      message: text.updateTitle,
      detail: text.updateBody,
      buttons: [text.download, text.later],
      defaultId: 0,
      cancelId: 1,
    })
    .then(({ response }) =>
      response === 0 ? shell.openExternal(DOWNLOAD_URL) : undefined
    )
    .catch(() => {
      console.warn('[updater] The download page could not be opened');
    });
  return true;
}

const name = dataName(app.isPackaged);
app.setName(name);
// A test run brings its own folder.
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', join(app.getPath('appData'), name));
app.userAgentFallback = browserName(app.userAgentFallback);
app.enableSandbox();
registerOwnScheme();
neverListenForDevices(app.commandLine);

if (app.requestSingleInstanceLock()) {
  // A packaged bundle declares the scheme; a source checkout must not take it.
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleProtocolUrl(url);
  });
  app.on('second-instance', (_event, argv) => {
    const url = protocolUrlFromArgv(argv);
    if (url) handleProtocolUrl(url);
    else showWindow();
  });
  app.on('activate', () => {
    showWindow();
    void bringLumen('click');
  });
  app.on('before-quit', () => {
    isEnding = true;
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  launchUrl = protocolUrlFromArgv(process.argv);
  app.whenReady().then(start, (error: unknown) => {
    console.error('[app] Startup failed', error);
    app.exit(1);
  });
} else {
  app.quit();
}
