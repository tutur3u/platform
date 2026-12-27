import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  app,
  autoUpdater,
  dialog,
  Menu,
  net,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron';
import { CHANNEL } from '../shared/news/entries.ts';
import { aiModels } from './ai-models/host.ts';
import { AppUse } from './app-use.ts';
import type { AppWindow } from './app-window.ts';
import { BarFold } from './bar-fold.ts';
import { PinFile } from './apps/pin-file.ts';
import { openAppIn } from './apps/calls.ts';
import { appsTable, teamTables } from './apps/tables.ts';
import { unsentTexts } from './chat/account.ts';
import { chatDisplay } from './chat/display.ts';
import { createChatTable } from './chat/table.ts';
import { startChoices } from './choices/start.ts';
import { openInSystemBrowser } from './computer.ts';
import {
  browserName,
  dataName,
  DOWNLOAD_URL,
  LUMEN_OFFLINE,
  LUMEN_WINDOW,
  PRODUCT_NAME,
  PROTOCOL_SCHEME,
  SESSION_PARTITION,
  UPDATE_FEED_URL,
  UPDATE_INTERVAL_MS,
} from './config.ts';
import { protocolUrlFromArgv, resolveOpenLink } from './deep-link.ts';
import { clearDownloads } from './downloads.ts';
import { createEngineHost } from './engine/host.ts';
import { lumenSettings } from './lumen-settings/table.ts';
import { createGraphTable } from './graph/table.ts';
import { type HomePart, startHome } from './home/start.ts';
import { LabsFile, labsTable } from './labs/labs-file.ts';
import { keepOffLocalNetwork, neverListenForDevices } from './local-network.ts';
import { mustUnlockFirst } from './lock/ask-first.ts';
import { type PreparedLock, prepareLock } from './lock/prepare.ts';
import { lockTable } from './lock/table.ts';
import {
  hasQuestion,
  isLocked,
  whenOpen,
  whileOpen,
  whileOpenNow,
} from './lock/state.ts';
import type { Libraries } from './libraries/libraries.ts';
import { startLibraries } from './libraries/start.ts';
import { createLumenService, type LumenService } from './lumen/service.ts';
import { menuTemplate } from './menu.ts';
import { NEWS_PLACE, NewsOnce } from './news/news-once.ts';
import { startNotices } from './notices/start.ts';
import { createNotifications } from './notifications/start.ts';
import { PendingLogin } from './oauth.ts';
import { pagesHere } from './pages/files.ts';
import { createOwnCalls, signInTable, storeTable } from './pages/own-calls.ts';
import { createOwnPages, type OwnPages } from './pages/own-pages.ts';
import {
  createSearchPages,
  createSettingsPages,
  type OverPages,
  type SettingsPages,
} from './pages/settings-pages.ts';
import { saveTable } from './pages/save-file.ts';
import { askToClose, askToLeave, askToOpen } from './questions.ts';
import { isPlainStart } from './plain-start.ts';
import { createRecordsTable } from './records/table.ts';
import {
  createRememberedTable,
  memoryPreferences,
} from './remembered/table.ts';
import { hardenSession } from './session.ts';
import { searchTable } from './search/table.ts';
import { appFacts } from './settings/facts.ts';
import { engineControl, passive } from './settings/engine.ts';
import { settingsProfile } from './settings/profile.ts';
import { settingsTable } from './settings/table.ts';
import { SideLists } from './side/lists.ts';
import { whileHere } from './still-here.ts';
import {
  appLanguage,
  appLocale,
  appText as text,
  onLanguage,
} from './language.ts';
import type { Strings } from './strings.ts';
import { FirstStart } from './this-mac/first-start.ts';
import { type Refusal, refusal } from './this-mac/gate.ts';
import { messageText } from './this-mac/message-text.ts';
import { Notes } from './this-mac/notes.ts';
import { Places } from './this-mac/places.ts';
import { ThisMac } from './this-mac/this-mac.ts';
import { registerOwnScheme } from './this-mac/view.ts';
import { type AppLook, startLook } from './theme/start.ts';
import { lookTable } from './theme/table.ts';
import { ownColour } from './theme/theme.ts';
import { unmarkUpdate } from './unpacked-update.ts';
import { createUpdateNotice } from './update-notice.ts';
import { createUpdater, type Updater } from './updater.ts';
import { decideNavigation } from './url-policy.ts';
import { opensEntry } from '../shared/search/groups.ts';
import { createAppWindow } from './window.ts';
import { boothsTable } from './worlds/booths.ts';
import { WindowPlace } from './window-place.ts';

const pendingLogin = new PendingLogin();
/** One for all pages that give a list, with a window or without. */
const side = new SideLists();
let appWindow: AppWindow | null = null;
/** The planner stays open while the app runs, with a window or without. */
let planner: { thisMac: ThisMac; notes: Notes } | null = null;
/**
 * Lumen's engine, for the app's own pages. No window shows a page of Lumen.
 * Null in an app without it. It outlives a window, never the app.
 */
let lumen: LumenService | null | undefined;
/** The app's own pages. They close with the window and open again. */
let pages: OwnPages | null | undefined;
/** Settings, over them and over everything else. */
let settings: SettingsPages | null = null;
/** The search over all apps, which lies there too. Its switch is in Labs. */
let searchBox: { pages: OverPages; isOn(): boolean } | null = null;
/** The app's own Home of the account. Its switch is in Labs. */
let home: HomePart | undefined;
/** Null until the app has started. */
let updates: { updater: Updater; check(): void } | null = null;
/** The apps in the bar. Only the app's own pages can change them. */
let pins: PinFile | undefined;
/** The names of the libraries of whoever is signed in. */
let libraries: Libraries | undefined;
/** What was new when somebody last saw it. */
let news: NewsOnce | undefined;
/** The one look of the whole app. It is there before the first window. */
let look: AppLook | undefined;
/** Nobody has chosen how to start. It stays so while no window is open. */
let isChoosing = false;
let showMenu = () => {};
/** Null where the app has no lock. */
let lock: PreparedLock | null = null;
/** Null where the window opens the same way each time. */
let place: WindowPlace | null = null;
/** A link that launched the app, held until the window can open it. */
let launchUrl: string | null = null;
const notices = createNotifications();

function showWindow(initialUrl?: string): void {
  if (appWindow) {
    if (initialUrl && !lock?.holds(initialUrl)) appWindow.open(initialUrl);
    if (appWindow.window.isMinimized()) appWindow.window.restore();
    appWindow.window.show();
    return;
  }
  // Until somebody unlocks it, there is no page at all.
  if (lock?.holds(initialUrl)) return lock.showBare();
  planner ??= openPlanner();
  if (LUMEN_WINDOW) place ??= openPlace();
  if (lumen === undefined) lumen = prepareLumen();
  pages ??= preparePages(planner.thisMac);
  // The planner is only for the Mac so far.
  const firstStart = new FirstStart(
    join(app.getPath('userData'), 'started'),
    process.platform === 'darwin',
    lumenFolder()
  );
  const isNewcomer = !firstStart.isDone;
  appWindow = createAppWindow({
    ...planner,
    lumen: null,
    mayClose: async (unattended) => (await lumen?.mayClose(unattended)) ?? true,
    pages,
    ...{ settings, home, pins, side },
    search: searchBox,
    locale: appLocale(),
    text,
    pendingLogin,
    choosing(is) {
      isChoosing = is;
      showMenu();
      // Once the page that was chosen has come to the front.
      if (!is && isNewcomer)
        setImmediate(() => firstStart.isDone && showNews(true));
    },
    firstStart,
    use: new AppUse(join(app.getPath('userData'), 'app-use.json')),
    fold: new BarFold(join(app.getPath('userData'), 'sidebar.json')),
    setMode: (mode) => void look?.call('mode', { mode }).catch(() => {}),
    libraries: openLibraries(),
    onHere: (here) => notices.hereChanged(here),
    ...(initialUrl && { initialUrl }),
  });
  place?.take(appWindow.window);
  notices.hereChanged();
  appWindow.window.on('closed', () => {
    pendingLogin.cancel();
    appWindow = null;
    void lumen?.close();
    settings?.close();
    searchBox?.pages.close();
    void pages?.close();
  });
  // Whoever follows a link wants that page. The news waits for the next start.
  if (!isNewcomer && !initialUrl) void whenOpen().then(() => showNews(false));
}

/** Opens "What's new" once after an update, over the page that comes first. */
function showNews(isNewcomer: boolean): void {
  // Also if this person begins with Lumen, or signs in.
  const welcome = isNewcomer ? news?.welcome() : null;
  if (!appWindow || !settings || isLocked() || appWindow.lumenInFront()) return;
  if (settings.isOpen) return;
  const place = isNewcomer ? welcome : news?.next();
  if (!place) return;
  searchBox?.pages.close();
  settings.open(place);
}

/** From the start on, so that a sign-out while the app was closed counts. */
const openLibraries = () =>
  (libraries ??= startLibraries(
    app.getPath('userData'),
    () => appWindow?.apps.isOffline() ?? false
  ));

/** Decided once, before the folder is chosen, and never again in this run. */
const isPlain = !app.isPackaged || isPlainStart(process);

/** Why the planner and Lumen may not open the data of the person. */
const refused = async (): Promise<Refusal | null> =>
  isPlain
    ? refusal({
        isPackaged: app.isPackaged,
        execPath: process.execPath,
        pid: process.pid,
        platform: process.platform,
        env: process.env,
      })
    : 'arguments';

/** Longer than Lumen may take, so a fault in it can't keep the app open. */
const LUMEN_LIMIT_MS = 7_000;

/** The first button goes back, also with Return and Escape. */
const STAY = { type: 'question', defaultId: 0, cancelId: 0 } as const;

/** The links of our own pages leave the app, also to our website. */
const leadsOut = (url: string): string | null => {
  const decision = decideNavigation(url);
  return decision.action === 'external' || decision.action === 'allow'
    ? decision.url
    : null;
};

function openPlace(): WindowPlace {
  return new WindowPlace(join(app.getPath('userData'), 'window.json'), () => {
    const main = screen.getPrimaryDisplay();
    const others = screen.getAllDisplays().filter(({ id }) => id !== main.id);
    return [main, ...others].map(({ workArea }) => workArea);
  });
}

/** This app's own, never that of a separate Lumen. */
const lumenFolder = () => join(app.getPath('userData'), 'Lumen');

function prepareLumen(): LumenService | null {
  const { isPackaged } = app;
  // Beside the archive, or in the folder the packager takes it from.
  const folder = isPackaged
    ? join(dirname(app.getAppPath()), 'lumen')
    : join(app.getAppPath(), 'engine');
  const program = process.platform === 'win32' ? 'lumen.exe' : 'lumen';
  const engine = join(folder, program);
  if (!existsSync(engine)) return null;
  const made = createLumenService({
    nativeChatOnly: true,
    folder: lumenFolder(),
    engine,
    get language() {
      return appLanguage();
    },
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    report: (reason, ms) => console.info('[chat-close]', reason, ms),
    keychain: isPackaged,
    offline: LUMEN_OFFLINE,
    refused: async () => (isPackaged ? refused() : null),
    // Without a window nobody can answer, so the first button counts.
    async ask(question) {
      const window = appWindow?.window;
      if (!window || mustUnlockFirst(window)) return 0;
      return whileOpen(async (signal) => {
        const box = { ...STAY, ...question, signal };
        return (await dialog.showMessageBox(window, box)).response;
      }, 0);
    },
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

/** Where to save what a page made. macOS itself asks before it replaces a file. */
async function chooseFile(
  name: string,
  extensions: string[]
): Promise<string | null> {
  const window = appWindow?.window;
  if (!window) return null;
  return whileOpen(async () => {
    const ask = () =>
      dialog.showSaveDialog(window, {
        defaultPath: join(app.getPath('downloads'), name),
        filters: [{ name: extensions[0]?.toUpperCase() ?? '', extensions }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
    const answer = await whileHere(window, ask, null);
    // The page then says that nothing was saved, if it is still there.
    if (!answer) throw new Error('The window has begun to close');
    return answer.filePath || null;
  }, null);
}

/** Something changed on this Mac, so whatever page is there asks again. */
function tellPages(reason?: 'account'): void {
  pages?.changed(reason);
  settings?.changed(reason);
  // It closed when the change began. It may have opened again since then.
  if (reason === 'account') searchBox?.pages.close();
  else searchBox?.pages.changed();
}

/** Only an app that was built with them has them. Nothing opens yet. */
function preparePages(mac: ThisMac): OwnPages | null {
  const apps = pagesHere();
  if (!apps) return null;
  news = new NewsOnce(join(app.getPath('userData'), 'news.json'));
  const ai = aiModels(lumenFolder(), () => ({ lumen, appWindow, tellPages }));
  pins = new PinFile(join(app.getPath('userData'), 'bar.json'), () => {
    appWindow?.drawBar();
    tellPages();
  });
  const labsAt = join(app.getPath('userData'), 'labs.json');
  const labs: LabsFile = new LabsFile(labsAt, () => {
    if (!labs.isOn('search')) searchBox?.pages.close();
    home?.turned();
    appWindow?.drawBar();
    showMenu();
    tellPages();
  });
  const barPins = pins;
  home = startHome(labs, openLibraries, () => ({ window: appWindow, pages }));
  const display = chatDisplay(() => tellPages());
  const kept = unsentTexts({
    changing: () => {
      settings?.changed('changing');
      searchBox?.pages.close();
    },
    renewed: () => settings?.changed('account'),
    changed: () => {
      display.reset();
      if (kept.person() === undefined) {
        settings?.changed('changing');
        pages?.changed('account');
        searchBox?.pages.close();
      } else tellPages('account');
    },
  });
  const library = createEngineHost({
    service: () => lumen ?? null,
    account: kept,
  });
  /** One list for all views. `pages/apart.ts` says which of them reaches what. */
  const host = {
    calls: createOwnCalls(
      [
        storeTable(mac),
        saveTable({ choose: chooseFile }),
        signInTable(() => appWindow?.openApp('user')),
        appsTable(() => appWindow?.apps ?? null, pins),
        boothsTable((address, options) => net.fetch(address, options)),
        ...(look ? [lookTable(look)] : []),
        lockTable(() => lock?.setting ?? null),
        startChoices(
          app.getPath('userData'),
          () => appWindow?.apps.isOffline() ?? false,
          () => appWindow?.apps.isHere() ?? true
        ),
        settingsProfile(() => {
          const apps = appWindow?.apps;
          return (
            !apps ||
            kept.person() == null ||
            apps.isHere() ||
            apps.isOffline() ||
            apps.isSignedIn() !== true
          );
        }),
        settingsTable({
          facts: () =>
            appFacts(
              updates?.updater ?? null,
              {
                lumen: false,
                engine: lumen != null,
                running: lumen?.session != null,
              },
              appWindow?.apps.own() ?? [],
              appWindow?.apps.isSignedIn() ?? null,
              appWindow?.apps.isHere() ?? false
            ),
          close: () => settings?.close(),
          go(way) {
            // Nothing leads to Lumen's own settings, which have no page here.
            if (way.to === 'lumen') return;
            if (way.to === 'app') {
              const here = appWindow?.apps;
              if (here?.own().includes(way.app)) here.showHere(way.app);
            } else appWindow?.openApp(way.to === 'sign-in' ? 'user' : 'apps');
          },
          checkForUpdate: () => updates?.check(),
        }),
        labsTable(labs),
        home.table,
        searchTable({
          mac,
          isOn: () => labs.isOn('search'),
          has(one) {
            const here = appWindow?.apps;
            if (!here) return false;
            // Without an account the screens of the planner are always there.
            const isScreen = one === 'tasks' || one === 'calendar';
            return (
              here.own().includes(one) ||
              (isScreen && here.isSignedIn() === false)
            );
          },
          open({ app: one, id }) {
            // The box may have closed for a lock since then.
            if (isLocked()) return;
            appWindow?.apps.showHere(one, opensEntry(one) ? id : undefined);
            searchBox?.pages.close();
          },
          close: () => searchBox?.pages.close(),
          pins: () => {
            const here = appWindow?.apps.isHere();
            const order = barPins.list(here ? 'out' : 'in');
            return appWindow?.recentLumen?.() && !order.includes('lumen')
              ? [...order, 'lumen' as const]
              : order;
          },
          openApp(one) {
            if (isLocked() || !appWindow) return;
            try {
              openAppIn(appWindow.apps, one);
            } catch {
              // It needs a sign-in that isn't known yet. Nothing has changed.
              console.warn('[search] The app could not be opened');
            }
            searchBox?.pages.close();
          },
        }),
        ...teamTables(() => ({ appWindow, pages, tellPages })),
        startNotices(
          app.getPath('userData'),
          () => appWindow?.apps.isOffline() ?? false,
          () => appWindow?.apps.isHere() ?? true
        ),
        notices.table(() => ({ appWindow, libraries, settings, pages })),
        display.table,
        createChatTable({
          engine: () => lumen?.session ?? null,
          start: async () => (await lumen?.open()) ?? false,
          samples: false,
          canAsk: () => appWindow?.acceptsQuestions?.() === true,
          isOpen: () => !isLocked(),
          maySend: async () => (await lumen?.maySend()) ?? false,
          async ask(question) {
            const window = appWindow?.window;
            if (!window) return 0;
            return whileOpen(async (signal) => {
              const box = { ...STAY, ...question, signal };
              return (await dialog.showMessageBox(window, box)).response;
            }, 0);
          },
          get language() {
            return appLanguage();
          },
          preferred: ai.preferred,
          kept,
        }),
        createRecordsTable(library),
        createGraphTable(library),
        engineControl(() => library.start()),
        lumenSettings(passive(library)),
        createRememberedTable(library),
        memoryPreferences(passive(library)),
        ai.table,
      ],
      () => !isLocked()
    ),
    // A page may show texts from elsewhere, so the person sees the address.
    openLink(url: string) {
      const address = leadsOut(url);
      if (!address || !appWindow) return;
      askToOpen(appWindow.window, text, address).then(
        (yes) => yes && openInSystemBrowser(address),
        // The window has closed during the question.
        () => {}
      );
    },
  };
  settings = createSettingsPages({
    ...host,
    changed: () => appWindow?.settingsChanged(),
    opened(at) {
      if (at === NEWS_PLACE) news?.seen();
    },
  });
  searchBox = {
    pages: createSearchPages({
      ...host,
      changed: () => appWindow?.settingsChanged(),
    }),
    isOn: () => labs.isOn('search'),
  };
  return createOwnPages({
    ...host,
    apps,
    colour: ownColour(),
    side,
    leaves: () => !appWindow || askToLeave(appWindow.window, text),
    closes: async () => !appWindow || askToClose(appWindow.window, text),
    changed() {
      appWindow?.coverChanged();
    },
  });
}

/** Opens nothing yet. It looks at the disk when somebody asks for it. */
function openPlanner(): { thisMac: ThisMac; notes: Notes } {
  const { names } = messageText(appLanguage());
  const thisMac = new ThisMac({
    places: new Places(join(app.getPath('userData'), 'This Mac')),
    keychain: safeStorage,
    now: () => new Date(),
    names,
    refused,
    copyFailed() {
      console.warn('[this-mac] The copy of today could not be made');
      notes.copyFailed();
    },
    letGo: () => searchBox?.pages.close(),
  });
  const notes = new Notes(thisMac, Date.now, {
    dismissed: () => look?.signInBanner.dismissed() ?? false,
    dismiss: () => look?.signInBanner.dismiss(),
  });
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
  // Before anything is drawn, so that the first window has the chosen look.
  look = startLook(() => appWindow?.window ?? null);
  look.onChange(tellPages);
  const webSession = session.fromPartition(SESSION_PARTITION);
  keepOffLocalNetwork(webSession);
  clearDownloads();
  hardenSession(webSession, text, {
    isWanted: (contents) => appWindow?.isWanted(contents) ?? false,
    inFront: async (contents) => (await appWindow?.inFront(contents)) ?? false,
  });

  const { thisMac, notes } = (planner ??= openPlanner());
  if (lumen === undefined) lumen = prepareLumen();
  pages ??= preparePages(thisMac);
  openLibraries();
  lock = prepareLock({
    about: () => text.about,
    file: join(app.getPath('userData'), 'app-lock.json'),
    // Not at the very first start, and never in a test of a release.
    mayOffer:
      app.isPackaged &&
      !app.commandLine.hasSwitch('user-data-dir') &&
      existsSync(join(app.getPath('userData'), 'started')),
    window: () => appWindow?.window ?? null,
    show: showWindow,
    changed: () => showMenu(),
    chosen: tellPages,
  });
  showMenu = () =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        lock?.lockedMenu() ??
          menuTemplate(text, messageText(appLanguage()), {
            open(app) {
              if (app === 'about' && (isLocked() || hasQuestion())) return;
              showWindow();
              if (app !== 'about') return appWindow?.openApp(app);
              if (isChoosing || isLocked() || !settings) return;
              searchBox?.pages.close();
              settings.open('/settings/about');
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
            hasLumen: pages?.has('chat') === true,
            hasPages: pages !== null,
            isChoosing,
            openInLumen: null,
            search: searchBox?.isOn()
              ? (byKeys) => {
                  showWindow();
                  appWindow?.openSearch(byKeys);
                }
              : null,
            back: () => appWindow?.back(),
            forward: () => appWindow?.forward(),
            reload: () => appWindow?.reload(),
            lock: lock?.items() ?? [],
          })
      )
    );
  notes.onReminds = showMenu;
  onLanguage(showMenu);
  showMenu();
  // Only the planner knows whether the reminder is on.
  void whenOpen()
    .then(() => thisMac.situation())
    .then(showMenu);

  if (launchUrl) handleProtocolUrl(launchUrl);
  else showWindow();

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
    tell: () => offerDownload(text),
  });
  const updater = createUpdater({
    feedUrl: UPDATE_FEED_URL,
    isPackaged: app.isPackaged,
    platform: process.platform,
    loadBackend: () => autoUpdater,
    unpacked: () => unmarkUpdate(app.getPath('home')),
    failed: () => notice.failed(),
    changed: tellPages,
  });
  const checkForUpdate = () => {
    if (updater.status === 'enabled' || updater.status === 'unavailable')
      void notice.check();
    updater.check();
  };
  updates = { updater, check: checkForUpdate };
  checkForUpdate();
  setInterval(checkForUpdate, UPDATE_INTERVAL_MS);
}

/** False if nobody can see it now. The app tries again later. */
function offerDownload(text: Strings): boolean {
  const window = appWindow?.window;
  if (!window || isLocked()) return false;
  const box = {
    type: 'info' as const,
    message: text.updateTitle,
    detail: text.updateBody,
    buttons: [text.download, text.later],
    defaultId: 0,
    cancelId: 1,
  };
  void whileOpen(
    async (signal) =>
      (await dialog.showMessageBox(window, { ...box, signal })).response === 0,
    false
  )
    .then((yes) => (yes ? shell.openExternal(DOWNLOAD_URL) : undefined))
    .catch(() => {
      console.warn('[updater] The download page could not be opened');
    });
  return true;
}

const name = dataName(app.isPackaged, isPlain);
app.setName(name);
// A test run brings its own folder.
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', join(app.getPath('appData'), name));
app.userAgentFallback = browserName(app.userAgentFallback);
app.enableSandbox();
registerOwnScheme();
neverListenForDevices(app.commandLine);

if (app.requestSingleInstanceLock()) {
  // Electron's default TERM handler is single-use. Keep ours installed
  // even when an update backs off or the person is answering a question.
  if (CHANNEL === 'canary' && process.platform === 'darwin') {
    process.on('SIGTERM', () => {
      if (appWindow) void appWindow.quitForUpdate?.();
      else if (app.isReady()) app.quit();
    });
  }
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
  app.on('activate', () => showWindow());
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
